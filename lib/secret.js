import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

// De APP_SECRET salen dos claves independientes: una cifra los tokens, la otra firma las sesiones.
function derive(use) {
  const secret = process.env.APP_SECRET ?? '';
  if (secret.length < 32) throw new Error('Falta APP_SECRET (mínimo 32 caracteres).');
  return Buffer.from(hkdfSync('sha256', secret, 'mobius-personas', use, 32));
}

export function encrypt(value) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', derive('tokens'), iv);
  const body = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}

export function decrypt(text) {
  const b = Buffer.from(text, 'base64');
  const d = createDecipheriv('aes-256-gcm', derive('tokens'), b.subarray(0, 12), { authTagLength: 16 });
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
}

const mac = (text) => createHmac('sha256', derive('sesion')).update(text).digest();

export function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${mac(body).toString('base64url')}`;
}

export function unsign(text) {
  const [body, signature] = String(text ?? '').split('.');
  if (!body || !signature) return null;
  const given = Buffer.from(signature, 'base64url');
  const expected = mac(body);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
}
