import { createPublicKey, verify } from 'node:crypto';
import { ApiError, requestJson } from './http.js';
import { sign, unsign } from './secret.js';

const DAYS = 7;
const denied = (message, status = 401) => new ApiError(message, { status });

const allowed = (email) => (process.env.ALLOWED_EMAILS ?? '').toLowerCase()
  .split(',').map((e) => e.trim()).filter(Boolean).includes(String(email).toLowerCase());

/** Valida el ID token de Google y devuelve el correo, si está habilitado. */
async function verifyGoogle(credential) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) throw denied('Falta configurar GOOGLE_CLIENT_ID.', 500);
  let header, claims, parts;
  try {
    parts = String(credential).split('.');
    [header, claims] = parts.slice(0, 2).map((p) => JSON.parse(Buffer.from(p, 'base64url').toString('utf8')));
  } catch { throw denied('El inicio de sesión no es válido.'); }

  const certs = await requestJson('Google', process.env.GOOGLE_CERTS_URL || 'https://www.googleapis.com/oauth2/v3/certs');
  const jwk = certs.keys?.find((k) => k.kid === header?.kid);
  const valid = parts.length === 3 && header?.alg === 'RS256' && jwk &&
    verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(parts[2], 'base64url')) &&
    claims.aud === clientId &&
    ['https://accounts.google.com', 'accounts.google.com'].includes(claims.iss) &&
    claims.exp * 1000 > Date.now();
  if (!valid) throw denied('El inicio de sesión no es válido.');
  // Google solo garantiza el dueño del correo en Gmail y en dominios de Workspace.
  const trusted = claims.email_verified === true && (claims.email?.toLowerCase().endsWith('@gmail.com') || claims.hd);
  if (!trusted || !allowed(claims.email)) throw denied('Esa cuenta de Google no tiene acceso.', 403);
  return claims.email.toLowerCase();
}

const secure = (url) => url.protocol === 'https:';
const cookieName = (url) => (secure(url) ? '__Host-sesion' : 'sesion');
const cookie = (url, value, maxAge) =>
  `${cookieName(url)}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure(url) ? '; Secure' : ''}`;

export async function login(store, url, credential) {
  const email = await verifyGoogle(credential);
  return cookie(url, await sign(store, { email, exp: Date.now() + DAYS * 86_400_000 }), DAYS * 86_400);
}
export const logout = (url) => cookie(url, '', 0);

/** La lista de correos se revisa en cada pedido: quitar uno le corta el acceso enseguida. */
export async function requireUser(store, req, url) {
  const pair = (req.headers.get('cookie') ?? '').split(/;\s*/).find((c) => c.startsWith(`${cookieName(url)}=`));
  const session = await unsign(store, pair?.slice(cookieName(url).length + 1));
  if (!session || session.exp < Date.now() || !allowed(session.email)) throw denied('Iniciá sesión para continuar.');
  return session.email;
}
