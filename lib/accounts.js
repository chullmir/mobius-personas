import { all } from './store.js';
import { encrypt, decrypt } from './secret.js';
import { ApiError } from './http.js';
import * as instagram from './instagram.js';
import * as buffer from './buffer.js';
import { settle } from './drafts.js';

const KEEP = 200; // posteos guardados por cuenta

export async function getAccount(store, id) {
  const account = await store.get(`account/${id}`);
  if (!account) throw new ApiError('Esa cuenta ya no existe.', { status: 404 });
  return account;
}

/** Relee antes de guardar, para no pisar cambios hechos durante una llamada a la red. */
async function patch(store, id, changes) {
  const account = await getAccount(store, id);
  await store.set(`account/${id}`, { ...account, ...changes });
}

/** Guarda el token solo si pertenece al usuario que se quería conectar. */
export async function connectInstagram(store, account, token) {
  const credentials = instagram.fromPastedToken(token);
  const me = await instagram.profile(credentials);
  if (me.handle.toLowerCase() !== account.handle.toLowerCase()) {
    throw new ApiError(`El token es de @${me.handle}, pero esta ficha es de @${account.handle}.`, { status: 409 });
  }
  await patch(store, account.id, {
    status: 'connected', remote_id: me.id, credentials: encrypt(credentials), followers: me.followers,
  });
}

async function withCredentials(store, id, work) {
  const account = await getAccount(store, id);
  if (account.status !== 'connected') throw new ApiError(`@${account.handle} no está conectada.`, { status: 409 });
  try {
    let credentials = decrypt(account.credentials);
    if (instagram.needsRefresh(credentials)) {
      try {
        credentials = await instagram.refresh(credentials);
        await patch(store, id, { credentials: encrypt(credentials) });
      } catch (e) {
        // Si la renovación falla pero el token todavía sirve, se sigue usando.
        if (e.auth || credentials.expires < Date.now()) throw e;
      }
    }
    return await work(account, credentials);
  } catch (e) {
    if (e.auth) await patch(store, id, { status: 'reconnect' });
    throw e;
  }
}

/** Las cuentas de X se conectan en Buffer; acá solo se guarda qué canal les corresponde. */
export async function connectX(store, account) {
  await patch(store, account.id, { status: 'connected', ...await buffer.findChannel(account.handle) });
}

async function savePosts(store, id, fresh, changes = {}) {
  const ids = new Set(fresh.map((p) => p.id));
  const old = ((await store.get(`posts/${id}`)) ?? []).filter((p) => !ids.has(p.id));
  const posts = [...fresh, ...old].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, KEEP);
  await store.set(`posts/${id}`, posts);
  await patch(store, id, { ...changes, last_sync: new Date().toISOString() });
}

const syncInstagram = (store, id) => withCredentials(store, id, async (account, credentials) => {
  const me = await instagram.profile(credentials);
  await savePosts(store, id, await instagram.posts(credentials, account.remote_id), { followers: me.followers });
});

async function syncX(store, account) {
  if (account.status !== 'connected') throw new ApiError(`@${account.handle} no está conectada.`, { status: 409 });
  const { usable, posts } = await buffer.activity(account);
  await savePosts(store, account.id, posts.filter((p) => p.status === 'sent').map(buffer.toPost),
    usable ? {} : { status: 'reconnect' });
  await settle(store, account.id, posts);
}

export async function sync(store, id) {
  const account = await getAccount(store, id);
  await (account.platform === 'x' ? syncX(store, account) : syncInstagram(store, id));
}

export async function syncAll(store) {
  const connected = (await all(store, 'account')).filter((a) => a.status === 'connected');
  await Promise.all(connected.map((a) => sync(store, a.id).catch((e) => console.error(`@${a.handle}: ${e.message}`))));
}

/** No deja borrar cuentas con posteos en Buffer: saldrían igual, sin que se vean acá. */
export async function removeAccounts(store, ids) {
  const drafts = (await all(store, 'draft')).filter((d) => ids.includes(d.account_id));
  if (drafts.some((d) => d.status !== 'draft')) {
    throw new ApiError('Tiene posteos programados. Cancelalos primero.', { status: 409 });
  }
  for (const d of drafts) await store.del(`draft/${d.id}`);
  for (const id of ids) {
    await store.del(`posts/${id}`);
    await store.del(`account/${id}`);
  }
}
