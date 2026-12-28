import { largo, MAX } from './largo.js';

const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const num = (n) => n.toLocaleString('es-AR');
const date = (d) => new Date(d).toLocaleString('es-AR', { dateStyle: 'medium', timeStyle: 'short' });
const NET = { x: 'X', instagram: 'Instagram' };

let state;
let selected = sessionStorage.selected || null;

async function api(method, path, body) {
  const res = await fetch(`/api${path}`, { method, body: body && JSON.stringify(body) });
  const data = await res.json();
  if (res.status === 401 && path !== '/login') { showLogin(); }
  if (!res.ok) throw new Error(data.error);
  return data;
}

let noticeTimer;
function notice(text) {
  // Con un diálogo abierto, el aviso va adentro: el resto de la página queda detrás.
  const inline = $('#dialog').open && $('#dialog .error');
  if (inline) { inline.textContent = text; return; }
  $('#notice').textContent = text;
  $('#notice').hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { $('#notice').hidden = true; }, 8000);
}

let loginShown = false;
async function showLogin() {
  if (loginShown) return;
  loginShown = true;
  if ($('#dialog').open) $('#dialog').close();
  document.body.classList.add('login');
  $('aside').hidden = true;
  $('#main').innerHTML = '<h2>Mobius Personas</h2><p class="soft">Entrá con una cuenta de Google habilitada.</p><div id="boton-google"></div><p class="error bad" role="alert"></p>';
  const fail = (text) => { $('#main .error').textContent = text; };
  try {
    const { google_client_id } = await api('GET', '/config');
    if (!google_client_id) return fail('Falta configurar GOOGLE_CLIENT_ID.');
    if (!window.google?.accounts) {
      await new Promise((ok, no) => {
        const script = document.createElement('script');
        script.src = 'https://accounts.google.com/gsi/client';
        script.onload = ok;
        script.onerror = () => no(new Error('No se pudo cargar el acceso de Google.'));
        document.head.append(script);
      });
    }
    google.accounts.id.initialize({
      client_id: google_client_id,
      callback: async ({ credential }) => {
        try {
          await api('POST', '/login', { credential });
          loginShown = false;
          await reload();
        } catch (e) { fail(e.message); }
      },
    });
    google.accounts.id.renderButton($('#boton-google'), { theme: 'outline', size: 'large', locale: 'es' });
  } catch (e) { fail(e.message); }
}

async function reload() {
  state = await api('GET', '/state');
  document.body.classList.remove('login');
  $('aside').hidden = false;
  $('#user').innerHTML = `${esc(state.email)}<br><button class="quiet" data-action="logout">Cerrar sesión</button>`;
  if (!state.personas.some((p) => p.id === selected)) selected = null;
  render();
}

function select(id) {
  selected = id;
  sessionStorage.selected = id ?? '';
  render();
}

function accountRow(a) {
  const status = {
    pending: '<span class="soft">Sin conectar</span>',
    connected: '<span class="good">Conectada</span>',
    reconnect: '<span class="bad">Hay que reconectarla</span>',
  }[a.status];
  const facts = [
    status,
    a.followers != null && `${num(a.followers)} seguidores`,
    a.last_sync ? `${a.week_posts} de ${a.weekly_goal} posteos en 7 días` : `Meta: ${a.weekly_goal} por semana`,
    a.last_sync && `Actualizada ${date(a.last_sync)}`,
  ].filter(Boolean);
  const main = a.status === 'connected'
    ? `${a.platform === 'x' ? `<button class="primary" data-action="generate" data-id="${a.id}">Proponer posteos</button>
      <button data-action="write" data-id="${a.id}">Escribir</button>` : ''}<button data-action="sync" data-id="${a.id}">Actualizar</button>`
    : `<button class="primary" data-action="connect" data-id="${a.id}">Conectar</button>`;
  return `<div class="account"><div><strong>@${esc(a.handle)}</strong> <span class="soft">${NET[a.platform]}</span>
    <div class="meta">${facts.map((f) => `<span>${f}</span>`).join('')}</div></div>
    <div class="row">${main}
      <button class="quiet" data-action="edit-goal" data-id="${a.id}">Meta</button>
      <button class="quiet" data-action="remove-account" data-id="${a.id}">Quitar</button></div></div>`;
}

function postRow(p) {
  const a = state.accounts.find((x) => x.id === p.account_id);
  const metrics = [['likes', 'me gusta'], ['replies', 'respuestas'], ['shares', 'compartidos'], ['views', 'vistas']]
    .filter(([k]) => p[k] != null).map(([k, label]) => `<span>${num(p[k])} ${label}</span>`).join('');
  const link = p.url?.startsWith('https://') ? `<a href="${esc(p.url)}" target="_blank" rel="noopener">Ver en ${NET[a.platform]}</a>` : '';
  return `<article class="post"><div class="meta"><span>@${esc(a.handle)} en ${NET[a.platform]}</span><span>${date(p.created_at)}</span><span>${esc(p.kind)}</span></div>
    <p>${esc(p.text) || '<span class="soft">Sin texto</span>'}</p><div class="meta">${metrics}${link}</div></article>`;
}

const localTime = (iso) => {
  const d = new Date(iso);
  return new Date(d - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

function draftRow(d) {
  const a = state.accounts.find((x) => x.id === d.account_id);
  const head = `<div class="meta"><span>@${esc(a.handle)} en ${NET[a.platform]}</span>${d.status === 'draft' ? '' : `<span>${date(d.due_at)}</span>`}</div>`;
  const error = d.error ? `<p class="bad">${esc(d.error)}</p>` : '';
  if (d.status !== 'draft') {
    return `<article class="post">${head}<p>${esc(d.text)}</p>${error}<div class="row">
      <button data-action="reopen" data-id="${d.id}">${d.status === 'queued' ? 'Cancelar y editar' : 'No está en Buffer: volver a borrador'}</button>
      ${d.status === 'uncertain' ? `<button class="quiet" data-action="discard" data-id="${d.id}">Ya está en Buffer: quitar de acá</button>` : ''}</div></article>`;
  }
  return `<article class="post draft" data-draft="${d.id}">${head}
    <textarea name="text" aria-label="Texto del posteo">${esc(d.text)}</textarea>
    <div class="meta count">${largo(d.text)} de ${MAX}</div>${error}
    <div class="row"><input type="datetime-local" name="due_at" aria-label="Fecha y hora" value="${localTime(d.due_at)}">
      ${d.ai ? `<label class="check"><input type="checkbox" name="label" ${d.label ? 'checked' : ''}> Marcar en X como hecho con IA</label>` : ''}
      <button class="primary" data-action="approve" data-id="${d.id}">Aprobar</button>
      <button class="quiet" data-action="discard" data-id="${d.id}">Descartar</button></div></article>`;
}

function draftFields(id) {
  const row = $(`[data-draft="${id}"]`);
  const due = new Date(row.querySelector('[name=due_at]').value);
  return {
    text: row.querySelector('[name=text]').value,
    due_at: Number.isNaN(due.getTime()) ? '' : due.toISOString(),
    label: row.querySelector('[name=label]')?.checked,
  };
}

// Los cambios se guardan al salir de cada campo. Las acciones esperan a que termine.
let saving = Promise.resolve();
document.addEventListener('change', (e) => {
  const id = e.target.closest('[data-draft]')?.dataset.draft;
  if (!id) return;
  const fields = draftFields(id);
  saving = saving.then(() => api('PUT', `/drafts/${id}`, fields)).catch((err) => notice(err.message));
});
document.addEventListener('input', (e) => {
  const row = e.target.name === 'text' && e.target.closest('[data-draft]');
  if (!row) return;
  const n = largo(e.target.value);
  row.querySelector('.count').textContent = `${n} de ${MAX}`;
  row.querySelector('.count').classList.toggle('bad', n > MAX);
});

const list = (rows) => `<div class="list">${rows.join('')}</div>`;

function render() {
  const persona = state.personas.find((p) => p.id === selected);
  $('#nav').innerHTML = `<button data-action="select" ${persona ? '' : 'aria-current="page"'}>Todas las cuentas</button>` +
    state.personas.map((p) => `<button data-action="select" data-id="${p.id}" ${p.id === selected ? 'aria-current="page"' : ''}>
      <span class="dot" style="background:${esc(p.color)}"></span>${esc(p.name)}</button>`).join('');

  if (!state.personas.length) {
    $('#main').innerHTML = `<h2>Creá tu primera persona</h2>
      <p class="soft" style="margin:8px 0 20px">Definí su voz y sus temas. Después le sumás sus cuentas de X e Instagram.</p>
      <button class="primary" data-action="new-persona">Nueva persona</button>`;
    return;
  }
  const accounts = state.accounts.filter((a) => !persona || a.persona_id === persona.id);
  const ids = new Set(accounts.map((a) => a.id));
  const posts = state.posts.filter((p) => ids.has(p.account_id));
  const pending = state.drafts.filter((d) => ids.has(d.account_id));
  const drafts = pending.filter((d) => d.status === 'draft');
  const queued = pending.filter((d) => d.status !== 'draft');
  const traits = persona ? [['Quién es', 'bio'], ['Voz', 'voice'], ['Temas', 'topics'], ['Evitar', 'avoid']].filter(([, k]) => persona[k]) : [];

  $('#main').innerHTML = `<div class="head"><h2>${persona ? esc(persona.name) : 'Todas las cuentas'}</h2>
    <div class="row">${persona ? `<button data-action="edit-persona">Editar persona</button>
      <button class="primary" data-action="new-account">Agregar cuenta</button>` : ''}</div></div>
    ${traits.length ? `<dl>${traits.map(([t, k]) => `<dt>${t}</dt><dd>${esc(persona[k])}</dd>`).join('')}</dl>` : ''}
    <h3>Cuentas</h3>
    ${accounts.length ? `<div class="list">${accounts.map(accountRow).join('')}</div>` : `<p class="soft">${persona ? 'Todavía no tiene cuentas.' : 'Elegí una persona para agregarle cuentas.'}</p>`}
    ${drafts.length ? `<div class="head section"><h3>Para revisar</h3>${drafts.length > 1 ? '<button data-action="approve-all">Aprobar todos</button>' : ''}</div>${list(drafts.map(draftRow))}` : ''}
    ${queued.length ? `<h3>Programados</h3>${list(queued.map(draftRow))}` : ''}
    <h3>Últimos posteos</h3>
    ${posts.length ? `<div class="list">${posts.slice(0, 60).map(postRow).join('')}</div>` : '<p class="soft">Van a aparecer cuando conectes una cuenta y toques Actualizar.</p>'}`;
}

/** Abre un formulario; se cierra solo si `submit` termina bien. */
function openForm(title, body, label, submit, extra = '') {
  const d = $('#dialog');
  d.innerHTML = `<h2>${title}</h2><form>${body}<p class="error bad" role="alert"></p>
    <div class="row"><button class="primary">${label}</button><button type="button" data-action="close">Cancelar</button>${extra}</div></form>`;
  d.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    const button = e.submitter ?? d.querySelector('.primary');
    button.disabled = true;
    try {
      await submit(Object.fromEntries(new FormData(e.target)));
      d.close();
      await reload();
    } catch (err) { notice(err.message); } finally { button.disabled = false; }
  };
  d.showModal();
}

const field = (name, label, value = '', hint = '') =>
  `<label>${label}${hint && `<small>${hint}</small>`}<textarea name="${name}">${esc(value)}</textarea></label>`;

function personaForm(p) {
  openForm(p ? 'Editar persona' : 'Nueva persona', `
    <label>Nombre<input name="name" required maxlength="80" value="${esc(p?.name)}"></label>
    <label>Color<input type="color" name="color" value="${esc(p?.color ?? '#5b5bd6')}"></label>
    ${field('bio', 'Quién es', p?.bio, 'La marca o personaje, en dos o tres frases.')}
    ${field('voice', 'Voz', p?.voice, 'Tono, trato (vos, usted), humor, largo de frases, emojis.')}
    ${field('topics', 'Temas', p?.topics, 'De qué habla.')}
    ${field('avoid', 'Evitar', p?.avoid, 'Palabras, temas o actitudes que no van.')}`,
  'Guardar', async (b) => {
    if (p) await api('PUT', `/personas/${p.id}`, b);
    else selected = (await api('POST', '/personas', b)).id;
  }, p ? '<button type="button" class="quiet" data-action="remove-persona">Eliminar</button>' : '');
}

const goalInput = (value) => `<label>Posteos por semana<input type="number" name="weekly_goal" min="0" max="200" required value="${value}"></label>`;

function accountForm() {
  openForm('Agregar cuenta', `
    <label>Red<select name="platform"><option value="x">X</option><option value="instagram">Instagram</option></select></label>
    <label>Usuario<small>La cuenta tiene que existir en la red. Si falta crearla:
      <a href="https://x.com/i/flow/signup" target="_blank" rel="noopener">crear en X</a> o
      <a href="https://www.instagram.com/accounts/emailsignup/" target="_blank" rel="noopener">crear en Instagram</a>.</small>
      <input name="handle" required maxlength="31" autocapitalize="none" spellcheck="false" placeholder="@usuario"></label>
    ${goalInput(3)}`, 'Agregar', (b) => api('POST', '/accounts', { ...b, persona_id: selected }));
}

function connectForm(a) {
  const d = $('#dialog');
  if (a.platform === 'instagram') {
    openForm(`Conectar @${esc(a.handle)}`, `
      <ol><li>En Instagram, pasá la cuenta a profesional (Empresa o Creador) y dejala pública.</li>
      <li>Entrá a tu app en <a href="https://developers.facebook.com/apps" target="_blank" rel="noopener">el panel de Meta</a>, en Instagram, API setup with Instagram login.</li>
      <li>Agregá la cuenta, tocá Generate token e iniciá sesión con @${esc(a.handle)}.</li>
      <li>Pegá el token acá.</li></ol>
      <label>Token<input type="password" name="token" required autocomplete="off"></label>`,
    'Conectar', (b) => api('POST', `/accounts/${a.id}/token`, b));
    return;
  }
  d.innerHTML = `<h2>Conectar @${esc(a.handle)}</h2>
    <ol><li>En <a href="https://publish.buffer.com" target="_blank" rel="noopener">Buffer</a>, conectá la cuenta @${esc(a.handle)} de X.</li>
    <li>Volvé acá y tocá Vincular.</li></ol><p class="error bad" role="alert"></p>
    <div class="row" style="margin-top:12px"><button class="primary" data-action="link-buffer" data-id="${a.id}">Vincular</button><button data-action="close">Cancelar</button></div>`;
  d.showModal();
}

const actions = {
  logout: async () => { await api('POST', '/logout'); location.reload(); },
  close: () => $('#dialog').close(),
  select: (id) => select(id || null),
  'new-persona': () => personaForm(),
  'edit-persona': () => personaForm(state.personas.find((p) => p.id === selected)),
  'remove-persona': () => {
    const p = state.personas.find((x) => x.id === selected);
    $('#dialog').close();
    openForm(`¿Eliminar ${esc(p.name)}?`, '<p>Se borran de este gestor sus cuentas y posteos guardados. En X e Instagram no cambia nada.</p>',
      'Eliminar', () => api('DELETE', `/personas/${p.id}`));
  },
  'new-account': accountForm,
  connect: (id) => connectForm(state.accounts.find((a) => a.id === id)),
  'edit-goal': (id) => {
    const a = state.accounts.find((x) => x.id === id);
    openForm(`Meta de @${esc(a.handle)}`, goalInput(a.weekly_goal), 'Guardar', (b) => api('PUT', `/accounts/${id}`, b));
  },
  'remove-account': (id) => {
    const a = state.accounts.find((x) => x.id === id);
    openForm(`¿Quitar @${esc(a.handle)}?`, '<p>Se borran su conexión y los posteos guardados acá. La cuenta sigue existiendo en la red.</p>',
      'Quitar', () => api('DELETE', `/accounts/${id}`));
  },
  'link-buffer': async (id, button) => {
    button.disabled = true;
    try { await api('POST', `/accounts/${id}/buffer`); $('#dialog').close(); await reload(); } finally { button.disabled = false; }
  },
  generate: (id) => {
    const a = state.accounts.find((x) => x.id === id);
    openForm(`Proponer posteos para @${esc(a.handle)}`, `
      <label>Cuántos<input type="number" name="count" min="1" max="10" required value="${Math.min(10, Math.max(1, a.weekly_goal))}"></label>
      <label>Tema de esta tanda<small>Opcional. Si no, usa los temas de la persona.</small><input name="topic" maxlength="300"></label>`,
    'Proponer', async (b) => {
      const r = await api('POST', `/accounts/${id}/generate`, b);
      if (r.repeated) setTimeout(() => notice(`Descarté ${r.repeated} por parecerse a otros posteos.`), 300);
    });
  },
  write: async (id) => { await api('POST', `/accounts/${id}/drafts`); await reload(); },
  approve: async (id, button) => {
    const fields = draftFields(id);
    button.disabled = true;
    try { await api('POST', `/drafts/${id}/approve`, fields); } finally { await reload(); }
  },
  'approve-all': () => {
    const batch = [...document.querySelectorAll('[data-draft]')].map((el) => [el.dataset.draft, draftFields(el.dataset.draft)]);
    openForm(`¿Aprobar ${batch.length} posteos?`, '<p>Se programan en Buffer con los textos y horarios que ves. Revisalos antes: se publican solos.</p>',
      'Aprobar todos', async () => {
        let failed = 0;
        for (const [id, fields] of batch) await api('POST', `/drafts/${id}/approve`, fields).catch(() => { failed++; });
        if (failed) setTimeout(() => notice(`${failed} no se pudieron programar. Abrí cada uno para ver por qué.`), 300);
      });
  },
  reopen: async (id, button) => {
    button.disabled = true;
    try { await api('POST', `/drafts/${id}/reopen`); } finally { await reload(); }
  },
  discard: async (id) => { await api('DELETE', `/drafts/${id}`); await reload(); },
  sync: async (id, button) => {
    button.disabled = true;
    button.textContent = 'Actualizando…';
    try { await api('POST', `/accounts/${id}/sync`); } finally { await reload(); }
  },
};

document.addEventListener('click', async (e) => {
  const button = e.target.closest('[data-action]');
  if (!button) return;
  try { await saving; await actions[button.dataset.action](button.dataset.id, button); } catch (err) { notice(err.message); }
});

reload().catch((err) => { if (!loginShown) notice(err.message); });
