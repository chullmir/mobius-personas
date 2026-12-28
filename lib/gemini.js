import { ApiError, requestJson } from './http.js';

const API = process.env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com';
const block = (title, text) => (text ? `\n## ${title}\n${text}\n` : '');

/** Propone textos para que una persona los revise. Nunca se publican sin aprobación. */
export async function propose({ persona, count, topic, recent }) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new ApiError('Falta configurar GEMINI_API_KEY.', { status: 500 });
  const system = `Escribís borradores de posteos para X. Los firma un seudónimo manejado por una persona, que revisa y corrige cada texto antes de publicarlo.
${block('Quién es', `${persona.name}. ${persona.bio}`)}${block('Voz', persona.voice)}${block('Temas', persona.topics)}${block('Evitar', persona.avoid)}
## Reglas
- Español rioplatense, salvo que la voz indique otra cosa. Máximo 250 caracteres por posteo.
- Cada posteo desarrolla una idea distinta y se entiende solo. Variá la forma de empezar.
- No inventes datos, cifras, citas ni noticias.
- No inventes experiencias personales, testimonios, títulos ni profesiones, ni digas haber usado un producto.
- Sin menciones a otras cuentas, links ni hashtags.`;
  const input = `Escribí ${count} posteos.${topic ? ` Tema de esta tanda: ${topic}.` : ''}${block('Ya publicado o pendiente: no lo repitas', recent.map((t) => `- ${t.replace(/\s+/g, ' ')}`).join('\n'))}`;

  let res;
  try {
    res = await requestJson('Gemini', `${API}/v1beta/interactions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key, 'api-revision': '2026-05-20' },
      body: JSON.stringify({
        model: process.env.GEMINI_MODEL || 'gemini-helium',
        store: false,
        system_instruction: system,
        input,
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: { posteos: { type: 'array', items: { type: 'string' } } },
            required: ['posteos'],
          },
        },
      }),
    });
  } catch (e) {
    if (e.httpStatus === 429) throw new ApiError('Se agotó por ahora el cupo gratuito de Gemini. Probá más tarde.', { status: 429 });
    throw e;
  }
  const text = (res.steps ?? []).filter((s) => s.type === 'model_output')
    .flatMap((s) => s.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('');
  try {
    return JSON.parse(text).posteos.map((t) => String(t).trim()).filter(Boolean).slice(0, count);
  } catch { throw new ApiError('Gemini no devolvió borradores utilizables. Probá de nuevo.'); }
}
