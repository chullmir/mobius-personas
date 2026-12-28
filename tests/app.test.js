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

before(async () => {
  fake = createServer((req, res) => {
    const path = req.url.split('?')[0];
    const send = (d, s = 200) => { res.writeHead(s); res.end(JSON.stringify(d)); };
    if (path === '/certs') return send({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1' }] });
    if (expired) return send({ error: { message: 'vencido', code: 190 } }, 400);
    if (path === '/v27.0/me') return send({ data: [{ user_id: '55', username: 'marca.ig', followers_count: 40 }] });
    if (path === '/v27.0/55/media') return send({ data: [{ id: 'm1', media_type: 'IMAGE', timestamp: '2026-12-01T10:00:00+0000', like_count: 5, comments_count: 0 }] });
    send({}, 404);
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${fake.address().port}`;
  Object.assign(process.env, {
    GOOGLE_CERTS_URL: `${base}/certs`, IG_API_BASE: base, GOOGLE_CLIENT_ID: 'cliente',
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
  assert.deepEqual(readdirSync(dir), []);
});
