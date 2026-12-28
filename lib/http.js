/**
 * Error con mensaje apto para mostrar. `auth`: hay que reconectar la cuenta.
 * `uncertain`: no se sabe si el servicio llegó a procesar el pedido.
 */
export class ApiError extends Error {
  constructor(message, { status = 502, auth = false, uncertain = false, httpStatus } = {}) {
    super(message);
    this.status = status;
    this.auth = auth;
    this.uncertain = uncertain;
    this.httpStatus = httpStatus;
  }
}

export async function requestJson(service, url, options = {}) {
  let res;
  try {
    res = await fetch(url, { ...options, signal: AbortSignal.timeout(20_000) });
  } catch {
    // No se incluye la URL: las de Instagram llevan el token.
    throw new ApiError(`No se pudo contactar a ${service}. Probá de nuevo.`, { uncertain: true });
  }
  const body = await res.json().catch(() => null);
  if (res.ok && body) return body;
  if (res.ok) throw new ApiError(`${service} dio una respuesta ilegible.`, { uncertain: true });
  const detail = body?.error?.message || body?.errors?.[0]?.message || body?.message || `HTTP ${res.status}`;
  // Meta informa token inválido con código 190.
  const auth = res.status === 401 || body?.error?.code === 190;
  throw new ApiError(`${service}: ${detail}`, { auth, uncertain: res.status >= 500, httpStatus: res.status });
}
