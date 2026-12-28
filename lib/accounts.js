import { all } from './store.js';
import { encrypt, decrypt } from './secret.js';
import { ApiError } from './http.js';
import * as instagram from './instagram.js';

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

export const sync = (store, id) => withCredentials(store, id, async (account, credentials) => {
  const me = await instagram.profile(credentials);
  const fresh = await instagram.posts(credentials, account.remote_id);
  const ids = new Set(fresh.map((p) => p.id));
  const old = ((await store.get(`posts/${id}`)) ?? []).filter((p) => !ids.has(p.id));
  const posts = [...fresh, ...old].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, KEEP);
  await patch(store, id, { followers: me.followers, last_sync: new Date().toISOString() });
  await store.set(`posts/${id}`, posts);
});

/** Los tokens de Instagram vencen si nadie los renueva en 60 días. */
export async function renewAll(store) {
  for (const a of await all(store, 'account')) {
    if (a.status !== 'connected') continue;
    await withCredentials(store, a.id, async () => {}).catch((e) => console.error(`@${a.handle}: ${e.message}`));
  }
}

export async function removeAccount(store, id) {
  await store.del(`account/${id}`);
  await store.del(`posts/${id}`);
}
