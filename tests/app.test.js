// Prueba la API completa contra versiones falsas de Google e Instagram.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { generateKeyPairSync, createSign, randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SITE = 'https://portal.example';
const dir = mkdtempSync(join(tmpdir(), 'mobius-'));
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const intruder = generateKeyPairSync('rsa', { modulusLength: 2048 });
let fake, handleApi, store, expired = false, cookie = '';
const net = { created: [], deleted: 0, fail: null, posts: [], texts: [], prompt: null };

before(async () => {
  fake = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const path = req.url.split('?')[0];
    const send = (d, s = 200) => { res.writeHead(s); res.end(JSON.stringify(d)); };
    if (path === '/certs') return send({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1' }] });
    if (path === '/v1beta/interactions') {
      net.prompt = JSON.parse(raw);
      return send({ status: 'completed', steps: [{ type: 'thought' }, { type: 'model_output', content: [{ type: 'text', text: JSON.stringify({ posteos: net.texts }) }] }] });
    }
    if (path === '/buffer') {
      const { query, variables } = JSON.parse(raw);
      if (query.includes('organizations')) return send({ data: { account: { organizations: [{ id: 'org' }] } } });
      if (query.includes('channels(')) return send({ data: { channels: ['uno', 'dos'].map((n) => ({ id: `c-${n}`, name: n, service: 'twitter' })) } });
      if (query.includes('createPost')) {
        if (net.fail === 'corte') return res.destroy();
        if (net.fail) return send({ data: { createPost: { message: net.fail } } });
        net.created.push(variables.input);
        return send({ data: { createPost: { post: { id: `b${net.created.length}` } } } });
      }
      if (query.includes('deletePost')) { net.deleted++; return send({ data: { deletePost: { __typename: 'DeletePostSuccess' } } }); }
      if (query.includes('metrics {')) return send({ data: null, errors: [{ message: 'sin plan', extensions: { code: 'FORBIDDEN' } }] });
      return send({ data: { channel: { isDisconnected: false, isLocked: false }, posts: { edges: net.posts.map((node) => ({ node })) } } });
    }
    if (expired) return send({ error: { message: 'vencido', code: 190 } }, 400);
    if (path === '/v27.0/me') return send({ data: [{ user_id: '55', username: 'marca.ig', followers_count: 40 }] });
    if (path === '/v27.0/55/media') return send({ data: [{ id: 'm1', media_type: 'IMAGE', timestamp: '2026-12-01T10:00:00+0000', like_count: 5, comments_count: 0 }] });
    send({}, 404);
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${fake.address().port}`;
  Object.assign(process.env, {
    GOOGLE_CERTS_URL: `${base}/certs`, BUFFER_API_BASE: `${base}/buffer`, BUFFER_API_KEY: 'b', GEMINI_API_BASE: base, GEMINI_API_KEY: 'g', IG_API_BASE: base, GOOGLE_CLIENT_ID: 'cliente',
    ALLOWED_EMAILS: 'Duena@gmail.com', APP_SECRET: randomBytes(32).toString('hex'),
  });
  ({ handleApi } = await import('../lib/api.js'));
  store = (await import('../lib/store.js')).fileStore(dir);
});
after(() => { fake.close(); rmSync(dir, { recursive: true, force: true }); });

function idToken(claims = {}, key = privateKey) {
  const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const body = `${part({ alg: 'RS256', kid: 'k1' })}.${part({
    aud: 'cliente', iss: 'https://accounts.google.com', exp: Date.now() / 1000 + 600,
    email: 'duena@gmail.com', email_verified: true, ...claims })}`;
  return `${body}.${createSign('RSA-SHA256').update(body).sign(key).toString('base64url')}`;
}
async function call(method, path, body, headers = {}) {
  const res = await handleApi(new Request(`${SITE}/api${path}`, {
    method, headers: { origin: SITE, cookie, ...headers }, body: body && JSON.stringify(body),
  }), store);
  return { status: res.status, body: await res.json(), setCookie: res.headers.get('set-cookie') };
}
const state = async () => (await call('GET', '/state')).body;

test('sin sesión no se lee ni se escribe', async () => {
  assert.equal((await call('GET', '/state')).status, 401);
  assert.equal((await call('POST', '/personas', { name: 'a' })).status, 401);
});

test('rechaza logins falsos, vencidos, de otra app o sin permiso', async () => {
  const status = async (t) => (await call('POST', '/login', { credential: t })).status;
  assert.equal(await status('basura'), 401);
  assert.equal(await status(idToken({}, intruder.privateKey)), 401);
  assert.equal(await status(idToken({ aud: 'otra' })), 401);
  assert.equal(await status(idToken({ iss: 'https://malo.example' })), 401);
  assert.equal(await status(idToken({ exp: 1 })), 401);
  assert.equal(await status(idToken({ email: 'otra@gmail.com' })), 403);
  assert.equal(await status(idToken({ email_verified: false })), 403);
});

test('la cuenta habilitada entra, con cookie protegida', async () => {
  const r = await call('POST', '/login', { credential: idToken() });
  assert.equal(r.status, 200);
  assert.match(r.setCookie, /^__Host-sesion=.*HttpOnly; SameSite=Strict;.*Secure$/);
  cookie = r.setCookie.split(';')[0];
  assert.equal((await state()).email, 'duena@gmail.com');
  assert.equal((await call('POST', '/personas', { name: 'a' }, { origin: 'https://malo.example' })).status, 403);
  const altered = `${cookie.slice(0, -4)}AAAA`;
  assert.equal((await call('GET', '/state', null, { cookie: altered })).status, 401);
});

test('el acceso funciona sin APP_SECRET', async () => {
  const before = process.env.APP_SECRET;
  delete process.env.APP_SECRET;
  const r = await call('POST', '/login', { credential: idToken() });
  assert.equal(r.status, 200);
  assert.equal((await call('GET', '/state', null, { cookie: r.setCookie.split(';')[0] })).status, 200);
  process.env.APP_SECRET = before;
});

test('quitar un correo corta la sesión abierta', async () => {
  const before = process.env.ALLOWED_EMAILS;
  process.env.ALLOWED_EMAILS = '';
  assert.equal((await call('GET', '/state')).status, 401);
  process.env.ALLOWED_EMAILS = before;
});

test('personas, cuentas e Instagram de punta a punta', async () => {
  const persona_id = (await call('POST', '/personas', { name: 'Uno', color: '#112233' })).body.id;
  const x = { persona_id, platform: 'x', handle: '@Marca_Uno', weekly_goal: 5 };
  assert.equal((await call('POST', '/accounts', x)).status, 200);
  assert.equal((await call('POST', '/accounts', { ...x, handle: 'marca_uno' })).status, 400);
  await call('POST', '/accounts', { persona_id, platform: 'instagram', handle: 'marca.ig', weekly_goal: 2 });
  await call('POST', '/accounts', { persona_id, platform: 'instagram', handle: 'otra.ig', weekly_goal: 2 });
  const find = async (h) => (await state()).accounts.find((a) => a.handle === h);

  assert.equal((await call('POST', `/accounts/${(await find('otra.ig')).id}/token`, { token: 'secreto-ig' })).status, 409);
  const { id } = await find('marca.ig');
  assert.equal((await call('POST', `/accounts/${id}/token`, { token: 'secreto-ig' })).status, 200);
  assert.equal((await call('POST', `/accounts/${id}/sync`)).status, 200);
  assert.equal((await call('POST', `/accounts/${id}/sync`)).status, 200);
  assert.equal((await state()).posts.length, 1);
  assert.equal((await find('marca.ig')).followers, 40);
  assert.ok(!('credentials' in await find('marca.ig')));
  for (const f of readdirSync(dir)) assert.ok(!readFileSync(join(dir, f), 'utf8').includes('secreto-ig'));

  expired = true;
  assert.equal((await call('POST', `/accounts/${id}/sync`)).status, 502);
  assert.equal((await find('marca.ig')).status, 'reconnect');

  await call('DELETE', `/personas/${persona_id}`);
  assert.deepEqual(readdirSync(dir), ['config__sesion.json']);
});

test('borradores: proponer, aprobar una sola vez, cancelar y publicar', async () => {
  const persona_id = (await call('POST', '/personas', { name: 'Seud', voice: 'seca' })).body.id;
  for (const handle of ['uno', 'dos']) await call('POST', '/accounts', { persona_id, platform: 'x', handle, weekly_goal: 3 });
  const account = async (h) => (await state()).accounts.find((a) => a.handle === h);
  const [uno, dos] = [(await account('uno')).id, (await account('dos')).id];
  for (const id of [uno, dos]) assert.equal((await call('POST', `/accounts/${id}/buffer`)).status, 200);

  const a = 'El colectivo siempre llega justo cuando prendés el mate en la parada';
  net.texts = [a, `${a}!`, 'Hoy la lluvia ordenó mejor el tránsito que cualquier semáforo'];
  assert.deepEqual((await call('POST', `/accounts/${uno}/generate`, { count: 3 })).body, { created: 2, repeated: 1 });
  assert.match(net.prompt.system_instruction, /seca/);
  assert.equal(net.created.length, 0, 'proponer no publica nada');

  const draft = async (t) => (await state()).drafts.find((d) => d.text.startsWith(t));
  const d = await draft('El colectivo');
  const approve = (x, extra = {}) => call('POST', `/drafts/${x.id}/approve`, { text: x.text, due_at: x.due_at, ...extra });
  assert.equal((await approve(d, { text: 'a'.repeat(281) })).status, 400);
  assert.equal((await approve(d, { due_at: '2020-01-01T00:00:00Z' })).status, 400);
  const twice = await Promise.all([approve(d), approve(d)]);
  assert.deepEqual(twice.map((r) => r.status).sort(), [200, 409]);
  assert.equal(net.created.length, 1);
  assert.deepEqual([net.created[0].channelId, net.created[0].aiAssisted, net.created[0].metadata.twitter.isAiGenerated], ['c-uno', true, true]);

  await call('POST', `/accounts/${dos}/drafts`);
  const own = (await state()).drafts.find((x) => x.account_id === dos);
  assert.equal((await approve(own, { text: a })).status, 409, 'no repite entre cuentas');
  assert.equal((await call('DELETE', `/accounts/${uno}`)).status, 409, 'no borra con programados');

  assert.equal((await call('POST', `/drafts/${d.id}/reopen`)).status, 200);
  assert.equal(net.deleted, 1);
  assert.equal((await approve(d)).status, 200);
  net.posts = [{ id: 'b2', text: d.text, status: 'sent', dueAt: d.due_at, sentAt: d.due_at, externalLink: 'https://x.com/uno/status/1' }];
  assert.equal((await call('POST', `/accounts/${uno}/sync`)).status, 200);
  assert.equal(await draft('El colectivo'), undefined);
  assert.equal((await state()).posts[0].text, d.text);
});

test('si Buffer rechaza se puede reintentar; si se corta, no se duplica', async () => {
  const d = (await state()).drafts.find((x) => x.text.startsWith('Hoy la lluvia'));
  const approve = () => call('POST', `/drafts/${d.id}/approve`, d);
  const status = async () => (await state()).drafts.find((x) => x.id === d.id).status;
  net.fail = 'cola llena';
  assert.match((await approve()).body.error, /cola llena/);
  assert.equal(await status(), 'draft');
  net.fail = 'corte';
  assert.equal((await approve()).status, 502);
  assert.equal(await status(), 'uncertain');
  net.fail = null;
  assert.equal((await approve()).status, 409);
  await call('POST', `/drafts/${d.id}/reopen`);
  assert.equal((await approve()).status, 200);
});

test('horarios: futuros, distintos y en horario argentino', async () => {
  const { slots } = await import('../lib/drafts.js');
  for (let n = 1; n <= 10; n++) {
    const all = slots(n);
    assert.equal(new Set(all).size, n, `${n} horarios`);
    for (const s of all) {
      assert.ok(new Date(s) > Date.now());
      assert.ok([10, 13, 18, 20].includes((new Date(s).getUTCHours() + 21) % 24));
    }
  }
});
