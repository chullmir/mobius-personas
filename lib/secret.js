import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { ApiError } from './http.js';

// Cifra los tokens de Instagram. Vive fuera de la base, para que una copia de los datos no alcance para leerlos.
function tokenKey() {
  const secret = process.env.APP_SECRET ?? '';
  if (secret.length < 32) throw new ApiError('Falta configurar APP_SECRET (mínimo 32 caracteres).', { status: 500 });
  return Buffer.from(hkdfSync('sha256', secret, 'mobius-personas', 'tokens', 32));
}

export function encrypt(value) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', tokenKey(), iv);
  const body = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}

export function decrypt(text) {
  const b = Buffer.from(text, 'base64');
  const d = createDecipheriv('aes-256-gcm', tokenKey(), b.subarray(0, 12), { authTagLength: 16 });
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
}

// La clave que firma las sesiones se genera sola la primera vez y nunca sale del servidor.
async function sessionKey(store) {
  await store.create('config/sesion', randomBytes(32).toString('base64'));
  return Buffer.from(await store.get('config/sesion'), 'base64');
}
const mac = (text, key) => createHmac('sha256', key).update(text).digest();

export async function sign(store, payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${mac(body, await sessionKey(store)).toString('base64url')}`;
}

export async function unsign(store, text) {
  const [body, signature] = String(text ?? '').split('.');
  if (!body || !signature) return null;
  const given = Buffer.from(signature, 'base64url');
  const expected = mac(body, await sessionKey(store));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
}
