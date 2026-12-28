import { all } from './store.js';
import { ApiError } from './http.js';
import { largo, MAX } from '../public/largo.js';
import * as buffer from './buffer.js';
import { propose } from './gemini.js';

const DAY = 86_400_000;
const fail = (message, status = 400) => new ApiError(message, { status });

export async function getDraft(store, id) {
  const draft = await store.get(`draft/${id}`);
  if (!draft) throw fail('Ese borrador ya no existe.', 404);
  return draft;
}
const put = (store, draft) => store.set(`draft/${draft.id}`, draft);

function words(text) {
  return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9]+/g) ?? [];
}
/** X prohíbe contenido igual o muy parecido entre cuentas de un mismo dueño. */
export function similar(a, b) {
  const [wa, wb] = [words(a), words(b)];
  if (wa.join(' ') === wb.join(' ')) return true;
  const grams = (w) => new Set(w.slice(2).map((_, i) => w.slice(i, i + 3).join(' ')));
  const [ga, gb] = [grams(wa), grams(wb)];
  const shared = [...ga].filter((g) => gb.has(g)).length;
  return shared > 0 && shared / (ga.size + gb.size - shared) > 0.4;
}

/** Textos de X ya publicados, programados o en borrador, con la cuenta a la que pertenecen. */
async function corpus(store) {
  const accounts = (await all(store, 'account')).filter((a) => a.platform === 'x');
  const published = await Promise.all(accounts.map(async (a) =>
    ((await store.get(`posts/${a.id}`)) ?? []).map((p) => ({ account_id: a.id, text: p.text }))));
  const drafts = await all(store, 'draft');
  return [...drafts.map((d) => ({ ...d, draft: true })), ...published.flat()];
}

/** Reparte los horarios en los próximos 7 días, entre las 10 y las 20 de Argentina (UTC-3). */
export function slots(count, now = Date.now()) {
  const hours = [10, 13, 18, 20];
  const today = Math.floor((now - 3 * 3_600_000) / DAY) * DAY;
  const perDay = Math.ceil(count / 7);
  return Array.from({ length: count }, (_, i) => {
    const day = 1 + Math.floor((i * 7) / count);
    const hour = perDay > 1 ? hours[i % hours.length] : hours[(i * 2 + 1) % hours.length];
    return new Date(today + day * DAY + (hour + 3) * 3_600_000).toISOString();
  }).sort();
}

const blank = (account_id, fields) => ({
  id: crypto.randomUUID(), account_id, text: '', ai: false, label: false, status: 'draft',
  buffer_id: null, error: null, ...fields,
});

function requireX(account) {
  if (account.platform !== 'x') throw fail('Por ahora los borradores son solo para X.');
}

export async function generate(store, account, { count, topic }) {
  requireX(account);
  const n = Number(count);
  if (!Number.isInteger(n) || n < 1 || n > 10) throw fail('Se pueden pedir entre 1 y 10 borradores.');
  const persona = await store.get(`persona/${account.persona_id}`);
  const existing = await corpus(store);
  const texts = await propose({
    persona, count: n, topic,
    recent: existing.filter((e) => e.account_id === account.id).slice(0, 30).map((e) => e.text),
  });
  const accepted = [];
  for (const text of texts) {
    if (![...existing.map((e) => e.text), ...accepted].some((t) => similar(t, text))) accepted.push(text);
  }
  const times = slots(accepted.length || 1);
  await Promise.all(accepted.map((text, i) =>
    put(store, blank(account.id, { text, due_at: times[i], ai: true, label: true }))));
  return { created: accepted.length, repeated: texts.length - accepted.length };
}

export async function write(store, account) {
  requireX(account);
  await put(store, blank(account.id, { due_at: slots(1)[0] }));
}

function fields(draft, body) {
  const due = new Date(body.due_at);
  if (Number.isNaN(due.getTime())) throw fail('Elegí fecha y hora.');
  return {
    text: String(body.text ?? '').trim().slice(0, 4000),
    due_at: due.toISOString(),
    label: draft.ai && body.label !== false,
  };
}

export async function save(store, id, body) {
  const draft = await getDraft(store, id);
  if (draft.status !== 'draft') throw fail('Ese posteo ya no se puede editar.', 409);
  await put(store, { ...draft, ...fields(draft, body) });
}

export async function approve(store, id, body) {
  const old = await getDraft(store, id);
  if (old.status !== 'draft') throw fail('Ese posteo ya fue aprobado.', 409);
  const draft = { ...old, ...fields(old, body), error: null };
  const account = await store.get(`account/${draft.account_id}`);
  if (account?.status !== 'connected') throw fail('Conectá la cuenta antes de aprobar.', 409);
  if (!draft.text) throw fail('El posteo está vacío.');
  if (largo(draft.text) > MAX) throw fail(`El posteo supera los ${MAX} caracteres.`);
  if (new Date(draft.due_at) < Date.now() + 5 * 60_000) throw fail('Elegí un horario al menos 5 minutos más adelante.');
  const twin = (await corpus(store)).find((e) => e.account_id !== draft.account_id && similar(e.text, draft.text));
  if (twin) throw fail('Es muy parecido a un posteo de otra de tus cuentas, y X no lo permite. Cambialo.', 409);

  // El candado evita que un doble clic lo programe dos veces.
  if (!await store.create(`lock/${id}`, true)) throw fail('Ese posteo ya se está aprobando.', 409);
  try {
    const buffer_id = await buffer.schedule({
      channelId: account.channel_id, text: draft.text, dueAt: draft.due_at, ai: draft.ai, label: draft.label,
    });
    await put(store, { ...draft, status: 'queued', buffer_id });
  } catch (e) {
    if (e instanceof ApiError && !e.uncertain) {
      await put(store, { ...draft, error: e.message });
      await store.del(`lock/${id}`);
    } else {
      // Sin respuesta clara, pudo haberse programado: reintentar solo podría duplicarlo.
      await put(store, { ...draft, status: 'uncertain', error: 'No sabemos si Buffer lo recibió. Fijate en Buffer antes de seguir.' });
    }
    throw e;
  }
}

/** Vuelve a borrador; si está programado, primero lo saca de Buffer. */
export async function reopen(store, id) {
  const draft = await getDraft(store, id);
  if (draft.status === 'draft') return;
  if (draft.status === 'queued') await buffer.cancel(draft.buffer_id);
  await put(store, { ...draft, status: 'draft', buffer_id: null, error: null });
  await store.del(`lock/${id}`);
}

export async function discard(store, id) {
  const draft = await getDraft(store, id);
  if (draft.status === 'queued') throw fail('Está programado. Primero cancelalo.', 409);
  await store.del(`draft/${id}`);
  await store.del(`lock/${id}`);
}

/** Aplica a los programados lo que informa Buffer. */
export async function settle(store, accountId, bufferPosts) {
  const byId = new Map(bufferPosts.map((p) => [p.id, p]));
  for (const draft of await all(store, 'draft')) {
    const remote = draft.account_id === accountId && draft.status === 'queued' && byId.get(draft.buffer_id);
    if (!remote) continue;
    if (remote.status === 'sent') {
      await store.del(`draft/${draft.id}`);
      await store.del(`lock/${draft.id}`);
    } else if (remote.status === 'error') {
      await put(store, { ...draft, status: 'draft', buffer_id: null, error: `No se publicó: ${remote.error?.message ?? 'error en Buffer'}` });
      await store.del(`lock/${draft.id}`);
    }
  }
}
