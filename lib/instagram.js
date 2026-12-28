import { requestJson } from './http.js';

const HOST = process.env.IG_API_BASE || 'https://graph.instagram.com';
const VERSION = 'v27.0';
const DAY = 86_400_000;

const get = (path, params) => requestJson('Instagram', `${HOST}${path}?${new URLSearchParams(params)}`);

// El panel de Meta entrega tokens de 60 días.
export const fromPastedToken = (access) => ({ access, expires: Date.now() + 60 * DAY });

// Se renuevan pasada la quincena, con margen de sobra antes del vencimiento.
export const needsRefresh = (c) => c.expires - Date.now() < 45 * DAY;
export async function refresh(c) {
  const t = await get('/refresh_access_token', { grant_type: 'ig_refresh_token', access_token: c.access });
  return { access: t.access_token, expires: Date.now() + t.expires_in * 1000 };
}

export async function profile(c) {
  const r = await get(`/${VERSION}/me`, { fields: 'user_id,username,followers_count', access_token: c.access });
  const u = r.data?.[0] ?? r;
  return { id: String(u.user_id), handle: u.username, followers: u.followers_count ?? null };
}

const KINDS = { IMAGE: 'imagen', VIDEO: 'video', CAROUSEL_ALBUM: 'carrusel' };

export async function posts(c, id) {
  const { data = [] } = await get(`/${VERSION}/${id}/media`, {
    fields: 'id,caption,media_type,permalink,timestamp,like_count,comments_count',
    limit: '25',
    access_token: c.access,
  });
  return data.map((p) => ({
    id: p.id,
    kind: KINDS[p.media_type] ?? 'post',
    text: p.caption ?? '',
    url: p.permalink ?? null,
    created_at: new Date(p.timestamp.replace(/([+-]\d\d)(\d\d)$/, '$1:$2')).toISOString(),
    likes: p.like_count ?? null,
    replies: p.comments_count ?? null,
    shares: null,
    views: null,
  }));
}
