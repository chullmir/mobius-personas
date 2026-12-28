import { ApiError } from './http.js';
import { all } from './store.js';
import { login, logout, requireUser } from './auth.js';
import { getAccount, connectInstagram, connectX, sync, removeAccounts } from './accounts.js';
import * as drafts from './drafts.js';

const bad = (message) => new ApiError(message, { status: 400 });
const clean = (v, max = 4000) => String(v ?? '').trim().slice(0, max);
const ID = '([0-9a-f-]{36})';
const route = (method, path, action) => [method, new RegExp(`^/api${path.replace(':id', ID)}$`), action];

function personaFields(b) {
  const name = clean(b.name, 80);
  if (!name) throw bad('La persona necesita un nombre.');
  const color = /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '#5b5bd6';
  return { name, color, bio: clean(b.bio), voice: clean(b.voice), topics: clean(b.topics), avoid: clean(b.avoid) };
}

function weeklyGoal(value) {
  const goal = Number(value);
  if (!Number.isInteger(goal) || goal < 0 || goal > 200) throw bad('La meta semanal va de 0 a 200.');
  return goal;
}

async function state({ store, email }) {
  const [personas, accounts, pending] = await Promise.all(['persona', 'account', 'draft'].map((k) => all(store, k)));
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const posts = [];
  const visible = await Promise.all(accounts.map(async ({ credentials, channel_id, organization_id, ...a }) => {
    const own = (await store.get(`posts/${a.id}`)) ?? [];
    posts.push(...own.map((p) => ({ ...p, account_id: a.id })));
    return { ...a, week_posts: own.filter((p) => p.created_at >= since).length };
  }));
  return {
    email,
    personas: personas.sort((a, b) => a.name.localeCompare(b.name, 'es')),
    accounts: visible.sort((a, b) => a.handle.localeCompare(b.handle)),
    drafts: pending.sort((a, b) => a.due_at.localeCompare(b.due_at)),
    posts: posts.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 300),
  };
}

const routes = [
  route('GET', '/state', state),
  route('POST', '/personas', async ({ store, body }) => {
    const persona = { id: crypto.randomUUID(), ...personaFields(body) };
    await store.set(`persona/${persona.id}`, persona);
    return { id: persona.id };
  }),
  route('PUT', '/personas/:id', async ({ store, id, body }) => {
    if (!await store.get(`persona/${id}`)) throw new ApiError('Esa persona ya no existe.', { status: 404 });
    await store.set(`persona/${id}`, { id, ...personaFields(body) });
  }),
  route('DELETE', '/personas/:id', async ({ store, id }) => {
    await removeAccounts(store, (await all(store, 'account')).filter((a) => a.persona_id === id).map((a) => a.id));
    await store.del(`persona/${id}`);
  }),
  route('POST', '/accounts', async ({ store, body }) => {
    const handle = clean(body.handle, 40).replace(/^@/, '');
    if (!['x', 'instagram'].includes(body.platform)) throw bad('Elegí X o Instagram.');
    if (!(body.platform === 'x' ? /^\w{1,15}$/ : /^[\w.]{1,30}$/).test(handle)) {
      throw bad('Ese usuario no es válido para la red elegida.');
    }
    const persona = clean(body.persona_id, 36);
    if (!new RegExp(`^${ID}$`).test(persona) || !await store.get(`persona/${persona}`)) throw bad('Esa persona ya no existe.');
    const repeated = (await all(store, 'account'))
      .some((a) => a.platform === body.platform && a.handle.toLowerCase() === handle.toLowerCase());
    if (repeated) throw bad(`@${handle} ya está cargada.`);
    const id = crypto.randomUUID();
    await store.set(`account/${id}`, {
      id, persona_id: persona, platform: body.platform, handle, weekly_goal: weeklyGoal(body.weekly_goal),
      status: 'pending', followers: null, last_sync: null,
    });
  }),
  route('PUT', '/accounts/:id', async ({ store, id, body }) => {
    await store.set(`account/${id}`, { ...await getAccount(store, id), weekly_goal: weeklyGoal(body.weekly_goal) });
  }),
  route('DELETE', '/accounts/:id', ({ store, id }) => removeAccounts(store, [id])),
  route('POST', '/accounts/:id/token', async ({ store, id, body }) => {
    const account = await getAccount(store, id);
    if (account.platform !== 'instagram') throw bad('Solo las cuentas de Instagram usan token.');
    const token = clean(body.token, 2000);
    if (!token) throw bad('Pegá el token generado en el panel de Meta.');
    await connectInstagram(store, account, token);
  }),
  route('POST', '/accounts/:id/buffer', async ({ store, id }) => {
    const account = await getAccount(store, id);
    if (account.platform !== 'x') throw bad('Por Buffer se conectan solo las cuentas de X.');
    await connectX(store, account);
  }),
  route('POST', '/accounts/:id/sync', ({ store, id }) => sync(store, id)),
  route('POST', '/accounts/:id/generate', async ({ store, id, body }) =>
    drafts.generate(store, await getAccount(store, id), { count: body.count, topic: clean(body.topic, 300) })),
  route('POST', '/accounts/:id/drafts', async ({ store, id }) => drafts.write(store, await getAccount(store, id))),
  route('PUT', '/drafts/:id', ({ store, id, body }) => drafts.save(store, id, body)),
  route('DELETE', '/drafts/:id', ({ store, id }) => drafts.discard(store, id)),
  route('POST', '/drafts/:id/approve', ({ store, id, body }) => drafts.approve(store, id, body)),
  route('POST', '/drafts/:id/reopen', ({ store, id }) => drafts.reopen(store, id)),
];

const json = (body, status = 200, headers = {}) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });

async function dispatch(req, store) {
  const url = new URL(req.url);
  if (req.method !== 'GET' && req.headers.get('origin') !== url.origin) {
    throw new ApiError('Origen no permitido.', { status: 403 });
  }
  let body = {};
  if (req.method !== 'GET') {
    const raw = await req.text();
    if (raw.length > 100_000) throw bad('El contenido es demasiado largo.');
    try { body = raw ? JSON.parse(raw) : {}; } catch { throw bad('Pedido inválido.'); }
  }
  const path = `${req.method} ${url.pathname}`;
  if (path === 'GET /api/config') return json({ google_client_id: process.env.GOOGLE_CLIENT_ID ?? '' });
  if (path === 'POST /api/login') return json({ ok: true }, 200, { 'set-cookie': await login(store, url, body?.credential) });
  if (path === 'POST /api/logout') return json({ ok: true }, 200, { 'set-cookie': logout(url) });

  const email = await requireUser(store, req, url);
  for (const [method, pattern, action] of routes) {
    const match = method === req.method && url.pathname.match(pattern);
    if (match) return json(await action({ store, email, id: match[1], body: body ?? {} }) ?? { ok: true });
  }
  return json({ error: 'No existe.' }, 404);
}

export async function handleApi(req, store) {
  try { return await dispatch(req, store); } catch (e) {
    if (e instanceof ApiError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: 'Error interno.' }, 500);
  }
}
