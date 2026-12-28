/** Error con mensaje apto para mostrar. `auth` indica que hay que reconectar la cuenta. */
export class ApiError extends Error {
  constructor(message, { status = 502, auth = false } = {}) {
    super(message);
    this.status = status;
    this.auth = auth;
  }
}

export async function requestJson(service, url, options = {}) {
  let res;
  try {
    res = await fetch(url, { ...options, signal: AbortSignal.timeout(20_000) });
  } catch {
    // No se incluye la URL: las de Instagram llevan el token.
    throw new ApiError(`No se pudo contactar a ${service}. Revisá la conexión.`);
  }
  const body = await res.json().catch(() => ({}));
  if (res.ok) return body;
  const detail = body.error_description || body.detail || body.error?.message || body.title || `HTTP ${res.status}`;
  // Meta informa token inválido con código 190; X rechaza refresh tokens con invalid_grant/invalid_request.
  const auth = res.status === 401 || body.error?.code === 190 ||
    ['invalid_grant', 'invalid_request'].includes(body.error);
  throw new ApiError(`${service}: ${detail}`, { auth });
}
