// Templater panel: plain browser JavaScript, no build step. Every call goes
// to the same API that clients use, with the API key the user signs in with.

const API = new URL('../', location.href);
const KEY_STORAGE = 'templater.key';
const STARTER = `<!doctype html>
<html>
  <head>
    <style>
      body { margin: 0; font-family: sans-serif; }
      .card { width: 600px; padding: 32px; background: #1d3557; color: #fff; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>{{title}}</h1>
      <p>{{subtitle}}</p>
    </div>
  </body>
</html>
`;

const $ = (id) => document.getElementById(id);

const state = {
  key: sessionStorage.getItem(KEY_STORAGE) ?? localStorage.getItem(KEY_STORAGE),
  me: null,
  templates: [],
  /** Leaving the editor with changes asks first. */
  dirty: false,
  /** Blob URLs of rendered files, revoked when replaced. */
  resultUrl: null,
};

// ---------------------------------------------------------------- helpers

/** Builds an element. Text is always set as text, never parsed as HTML. */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (name.startsWith('on')) el.addEventListener(name.slice(2), value);
    else if (name === 'class') el.className = value;
    else if (name === 'value' || (name in el && typeof value !== 'string'))
      el[name] = value;
    else if (value !== false)
      el.setAttribute(name, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : String(child));
  }
  return el;
}

function toast(message, bad = false) {
  const el = h(
    'div',
    { class: bad ? 'toast bad' : 'toast', role: 'status' },
    message,
  );
  $('toasts').append(el);
  setTimeout(() => el.remove(), bad ? 7000 : 3500);
}

function ask(message, ok = 'Delete') {
  const dialog = $('dialog');
  $('dialog-text').textContent = message;
  $('dialog-ok').textContent = ok;
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) =>
    dialog.addEventListener(
      'close',
      () => resolve(dialog.returnValue === 'ok'),
      {
        once: true,
      },
    ),
  );
}

function debounce(fn, ms) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

/** Small line icons (trusted constants, never data). */
const ICONS = {
  logo: '<path d="M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><path d="M8 8h8M8 12h5"/><circle cx="15.5" cy="16" r="1.5"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 8-8M16 7l3 3M14 9l2 2"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17h.01"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
  upload: '<path d="M12 21V9M7 14l5-5 5 5M5 3h14"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  duplicate:
    '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  code: '<path d="m8 8-4 4 4 4M16 8l4 4-4 4M14 4l-4 16"/>',
  logout: '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/>',
  sidebar:
    '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 10l-2 2 2 2"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
};

function icon(name) {
  const span = document.createElement('span');
  span.className = 'icon';
  span.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
  return span;
}

/** Fills the static page's `data-icon` placeholders. */
function hydrateIcons(root = document) {
  for (const el of root.querySelectorAll('[data-icon]')) {
    if (!el.firstChild)
      el.replaceWith(
        Object.assign(icon(el.dataset.icon), {
          className: `icon ${el.className}`.trim(),
        }),
      );
  }
}

/**
 * A dropdown under `anchor`. Items: `{ label, icon, onSelect, danger }`, or
 * '-' for a divider. Closes on a choice, Escape or a click elsewhere.
 */
function openMenu(anchor, items) {
  const menu = $('menu');
  if (!menu.hidden && menu.anchor === anchor) return closeMenu();
  menu.anchor = anchor;
  menu.replaceChildren(
    ...items.filter(Boolean).map((item) =>
      item === '-'
        ? h('hr', {})
        : h(
            'button',
            {
              type: 'button',
              role: 'menuitem',
              class: item.danger ? 'danger' : '',
              onclick: () => {
                closeMenu();
                item.onSelect();
              },
            },
            item.icon ? icon(item.icon) : null,
            item.label,
          ),
    ),
  );
  menu.hidden = false;
  const box = anchor.getBoundingClientRect();
  const width = menu.offsetWidth;
  const height = menu.offsetHeight;
  const left = Math.min(box.left, innerWidth - width - 8);
  const below = box.bottom + 4 + height < innerHeight;
  menu.style.left = `${Math.max(8, left)}px`;
  menu.style.top = `${below ? box.bottom + 4 : box.top - height - 4}px`;
  anchor.setAttribute('aria-expanded', 'true');
  menu.querySelector('button')?.focus();
}

function closeMenu() {
  const menu = $('menu');
  if (menu.hidden) return;
  menu.hidden = true;
  menu.anchor?.setAttribute('aria-expanded', 'false');
  menu.anchor = null;
}

function copy(text, what) {
  return navigator.clipboard
    .writeText(text)
    .then(() => toast(`${what} copied`))
    .catch(() => toast('Copying failed: your browser blocked it', true));
}

function download(text, filename, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  h('a', { href: url, download: filename }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** "3 min ago", "yesterday", or a date. */
function timeAgo(value) {
  const seconds = (Date.now() - new Date(value).getTime()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  if (seconds < 60) return rtf.format(-Math.round(seconds), 'second');
  if (seconds < 3600) return rtf.format(-Math.round(seconds / 60), 'minute');
  if (seconds < 86_400) return rtf.format(-Math.round(seconds / 3600), 'hour');
  if (seconds < 7 * 86_400)
    return rtf.format(-Math.round(seconds / 86_400), 'day');
  return new Date(value).toLocaleDateString();
}

class ApiError extends Error {
  constructor(status, message, retryAfter) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

/** Calls the API. JSON in and out unless `raw` asks for the Response. */
async function api(
  path,
  { method = 'GET', body, raw = false, key = state.key } = {},
) {
  const res = await fetch(new URL(path, API), {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    try {
      const err = await res.json();
      const detail = Array.isArray(err.message)
        ? err.message.join('\n')
        : err.message;
      if (detail) message = detail;
    } catch {
      // Not JSON: keep the status line.
    }
    if (res.status === 401 && key === state.key)
      signOut('Your key was not accepted.');
    throw new ApiError(res.status, message, res.headers.get('Retry-After'));
  }
  if (raw) return res;
  if (res.status === 204) return undefined;
  const type = res.headers.get('Content-Type') ?? '';
  return type.includes('json') ? res.json() : res.text();
}

const isAdmin = () => state.me?.role === 'admin';
/** The admin, or a key allowed to create, edit and delete templates. */
const canWrite = () =>
  isAdmin() || (state.me?.permissions ?? []).includes('templates:write');

function formatDate(value) {
  return new Date(value).toLocaleString();
}

function formatBytes(n) {
  return n < 1024
    ? `${n} B`
    : n < 1048576
      ? `${(n / 1024).toFixed(1)} KB`
      : `${(n / 1048576).toFixed(1)} MB`;
}

/** A template name from a file name: lowercase, dashes, no extension. */
function nameFromFile(file) {
  return (
    file
      .replace(/\.(html?|hbs|handlebars)$/i, '')
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^[^a-z0-9]+/, '')
      .slice(0, 100) || 'template'
  );
}

// ------------------------------------------------------------ sign in/out

async function signIn(key, remember) {
  const me = await api('me', { key });
  state.key = key;
  state.me = me;
  sessionStorage.setItem(KEY_STORAGE, key);
  if (remember) localStorage.setItem(KEY_STORAGE, key);
  else localStorage.removeItem(KEY_STORAGE);
  await showApp();
}

function signOut(message) {
  state.key = null;
  state.me = null;
  state.dirty = false;
  sessionStorage.removeItem(KEY_STORAGE);
  localStorage.removeItem(KEY_STORAGE);
  closeMenu();
  $('app').hidden = true;
  // The next key may not reach the page this one was on.
  history.replaceState(null, '', location.pathname);
  lastHash = '';
  $('sign-in').hidden = false;
  $('sign-in-error').hidden = !message;
  $('sign-in-error').textContent = message ?? '';
  $('key').value = '';
  $('key').focus();
}

async function showApp() {
  $('sign-in').hidden = true;
  $('app').hidden = false;
  const { name, role } = state.me;
  $('who-name').textContent = name;
  $('who-role').textContent =
    role === 'admin'
      ? 'Admin'
      : canWrite()
        ? 'Can manage templates'
        : 'Render only';
  $('avatar').textContent = name.slice(0, 1).toUpperCase();
  for (const el of document.querySelectorAll('.admin-only')) {
    el.hidden = !isAdmin();
  }
  for (const el of document.querySelectorAll('.can-write')) {
    el.hidden = !canWrite();
  }
  await loadTemplates();
  await route();
}

// --------------------------------------------------------------- sidebar

async function loadTemplates() {
  state.templates = await api('templates');
  drawList();
}

function drawList() {
  const query = $('search').value.trim().toLowerCase();
  const current = currentId();
  const items = state.templates.filter(
    (t) => t.name.includes(query) || t.id.startsWith(query),
  );
  $('count').textContent = state.templates.length
    ? String(state.templates.length)
    : '';
  $('templates').replaceChildren(
    ...items.map((t) =>
      h(
        'li',
        {},
        h(
          'a',
          {
            href: `#/t/${t.id}`,
            class: t.id === current ? 'active' : '',
            title: t.name,
          },
          h('span', { class: 'item-name' }, t.name),
          h('span', { class: 'item-meta' }, timeAgo(t.updatedAt)),
        ),
      ),
    ),
  );
  $('empty-list').hidden = items.length > 0;
  $('empty-list').textContent = state.templates.length
    ? 'No template matches.'
    : 'No templates yet.';
}

// ---------------------------------------------------------------- routing

function currentId() {
  return location.hash.match(/^#\/t\/([0-9a-f-]{36})/)?.[1];
}

let lastHash = location.hash;

async function route() {
  if (!state.me) return;
  const hash = location.hash;
  if (state.dirty && hash !== lastHash) {
    if (
      !(await ask('You have unsaved changes. Leave without saving?', 'Leave'))
    ) {
      history.replaceState(null, '', lastHash || '#/');
      return;
    }
  }
  state.dirty = false;
  lastHash = hash;
  drawList();
  closeMenu();
  const content = $('content');
  const section =
    hash === '#/keys' ? 'keys' : hash === '#/help' ? 'help' : 'templates';
  for (const link of document.querySelectorAll('[data-nav]')) {
    link.classList.toggle('active', link.dataset.nav === section);
  }
  $('list-pane').hidden = section !== 'templates';
  $('app').classList.toggle('wide', section !== 'templates');
  content.scrollTop = 0;
  try {
    const match = hash.match(/^#\/t\/([0-9a-f-]{36})(\/edit|\/code)?$/);
    if (section === 'keys' && isAdmin()) {
      await showKeys(content);
    } else if (section === 'help') {
      showHelp(content);
    } else if (hash === '#/new' && canWrite()) {
      showEditor(content, {
        name: pendingUpload?.name ?? '',
        html: pendingUpload?.html ?? STARTER,
      });
      pendingUpload = null;
    } else if (match) {
      const id = match[1];
      const [meta, source] = await Promise.all([
        api(`templates/${id}`),
        api(`templates/${id}/source`),
      ]);
      if (match[2] === '/edit' && canWrite()) {
        showEditor(content, { ...meta, html: source });
      } else if (match[2] === '/code') {
        await showCode(content, meta);
      } else {
        showUse(content, meta, source);
      }
    } else {
      showHome(content);
    }
  } catch (error) {
    content.replaceChildren(
      h('div', { class: 'card' }, h('p', { class: 'error' }, error.message)),
    );
  }
}

function showHome(content) {
  const recent = [...state.templates]
    .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))
    .slice(0, 6);
  content.replaceChildren(
    h(
      'div',
      { class: 'page-head' },
      h('h1', {}, `Welcome, ${state.me.name}`),
      h(
        'p',
        { class: 'muted' },
        canWrite()
          ? 'Pick a template to fill in and render, or create a new one.'
          : 'Pick a template to fill in and render.',
      ),
    ),
    canWrite()
      ? h(
          'div',
          { class: 'tiles' },
          tile('plus', 'New template', 'Start from a small example', () => {
            location.hash = '#/new';
          }),
          tile(
            'upload',
            'Upload HTML',
            'Or drop a file anywhere on the page',
            () => $('upload').click(),
          ),
          tile('help', 'Template syntax', 'Handlebars in two minutes', () => {
            location.hash = '#/help';
          }),
        )
      : null,
    recent.length
      ? h(
          'div',
          { class: 'card' },
          h('h2', {}, 'Recently changed'),
          h(
            'ul',
            { class: 'recent' },
            recent.map((t) =>
              h(
                'li',
                {},
                h('a', { href: `#/t/${t.id}` }, icon('file'), t.name),
                h('span', { class: 'muted' }, timeAgo(t.updatedAt)),
              ),
            ),
          ),
        )
      : h(
          'div',
          { class: 'card empty-state' },
          icon('layers'),
          h('h2', {}, 'No templates yet'),
          h(
            'p',
            { class: 'muted' },
            canWrite()
              ? 'Create one or upload an HTML file to get started.'
              : 'Ask the admin to add one, or for a key that can manage templates.',
          ),
        ),
  );
}

function tile(iconName, title, text, onclick) {
  return h(
    'button',
    { type: 'button', class: 'tile', onclick },
    icon(iconName),
    h('strong', {}, title),
    h('span', { class: 'muted' }, text),
  );
}

function header(meta, active) {
  const tab = (key, href, label) =>
    h('a', { href, class: active === key ? 'active' : '' }, label);
  const more = h(
    'button',
    {
      type: 'button',
      class: 'icon-button',
      title: 'More actions',
      'aria-haspopup': 'menu',
    },
    icon('more'),
  );
  more.addEventListener('click', () =>
    openMenu(more, [
      { label: 'Copy id', icon: 'copy', onSelect: () => copy(meta.id, 'Id') },
      {
        label: 'Copy link to this page',
        icon: 'link',
        onSelect: () => copy(location.href, 'Link'),
      },
      {
        label: 'Download HTML',
        icon: 'download',
        onSelect: async () =>
          download(
            await api(`templates/${meta.id}/source`),
            `${meta.name}.hbs`,
            'text/html',
          ),
      },
      canWrite()
        ? {
            label: 'Duplicate',
            icon: 'duplicate',
            onSelect: () => duplicate(meta),
          }
        : null,
      canWrite() ? '-' : null,
      canWrite()
        ? {
            label: 'Delete…',
            icon: 'trash',
            danger: true,
            onSelect: () => remove(meta),
          }
        : null,
    ]),
  );
  return h(
    'div',
    { class: 'page-head' },
    h(
      'div',
      { class: 'crumbs' },
      h('a', { href: '#/' }, 'Templates'),
      h('span', {}, '/'),
      h('span', {}, meta.name),
    ),
    h(
      'div',
      { class: 'row' },
      h('h1', {}, meta.name),
      h('span', { class: 'spacer' }),
      h(
        'span',
        { class: 'muted small-text', title: formatDate(meta.updatedAt) },
        `Updated ${timeAgo(meta.updatedAt)}`,
      ),
      more,
    ),
    h(
      'nav',
      { class: 'tabs' },
      tab('use', `#/t/${meta.id}`, 'Fill & render'),
      canWrite() ? tab('edit', `#/t/${meta.id}/edit`, 'Edit') : null,
      tab('code', `#/t/${meta.id}/code`, 'Use from code'),
    ),
  );
}

async function duplicate(meta) {
  try {
    const html = await api(`templates/${meta.id}/source`);
    const names = new Set(state.templates.map((t) => t.name));
    let name = `${meta.name}-copy`.slice(0, 100);
    for (let n = 2; names.has(name); n++) name = `${meta.name}-copy-${n}`;
    const created = await api('templates', {
      method: 'POST',
      body: { name, html },
    });
    toast(`Created ${created.name}`);
    await loadTemplates();
    location.hash = `#/t/${created.id}/edit`;
  } catch (error) {
    toast(error.message, true);
  }
}

async function remove(meta) {
  if (
    !(await ask(`Delete the template "${meta.name}"? This cannot be undone.`))
  )
    return;
  try {
    await api(`templates/${meta.id}`, { method: 'DELETE' });
    localStorage.removeItem(`templater.data.${meta.id}`);
    toast(`Deleted ${meta.name}`);
    state.dirty = false;
    await loadTemplates();
    location.hash = '#/';
  } catch (error) {
    toast(error.message, true);
  }
}

// ------------------------------------------------------- code and help

/** `curl` and MCP examples for one template, with its example data. */
async function showCode(content, meta) {
  const { sample } = await api(`templates/${meta.id}/fields`);
  const base = API.href.replace(/\/$/, '');
  const body = JSON.stringify(
    { templateId: meta.id, data: sample, format: 'png' },
    null,
    2,
  );
  const block = (title, text, note) =>
    h(
      'div',
      { class: 'card' },
      h(
        'div',
        { class: 'row' },
        h('h2', {}, title),
        h('span', { class: 'spacer' }),
        h(
          'button',
          { type: 'button', class: 'small', onclick: () => copy(text, title) },
          icon('copy'),
          'Copy',
        ),
      ),
      note ? h('p', { class: 'muted' }, note) : null,
      h('pre', { class: 'snippet' }, text),
    );
  content.replaceChildren(
    header(meta, 'code'),
    block(
      'Render and download',
      `curl -X POST ${base}/render \\\n  -H "Authorization: Bearer $TEMPLATER_KEY" \\\n  -H 'content-type: application/json' \\\n  -d '${body.replace(/'/g, "'\\''")}' \\\n  -o ${meta.name}.png`,
      'Answers with the file. Add width, height, scale, format (png, webp, pdf) and the other options as needed.',
    ),
    block(
      'Render in the background',
      `curl -X POST "${base}/render?async=true" \\\n  -H "Authorization: Bearer $TEMPLATER_KEY" \\\n  -H 'content-type: application/json' \\\n  -d '${body.replace(/'/g, "'\\''")}'\n\n# then follow the jobId until it's done\ncurl ${base}/jobs/<jobId> -H "Authorization: Bearer $TEMPLATER_KEY"\n# result.downloadUrl needs no key: curl "${base}<downloadUrl>" -o ${meta.name}.png`,
      'Answers 202 with a jobId at once. Files are deleted after 15 minutes by default.',
    ),
    block(
      'From an AI agent (MCP)',
      `Server: ${base}/mcp  (Streamable HTTP, header Authorization: Bearer <key>)\n\nrender_template ${JSON.stringify({ templateId: meta.id, data: sample, format: 'png' })}`,
      'Any key can call list_templates, get_template and render_template. create_template and update_template need a key allowed to manage templates.',
    ),
  );
}

function showHelp(content) {
  const row = (code, text) =>
    h('tr', {}, h('td', {}, h('code', {}, code)), h('td', {}, text));
  content.replaceChildren(
    h(
      'div',
      { class: 'page-head' },
      h('h1', {}, 'Help'),
      h(
        'p',
        { class: 'muted' },
        'Templates are HTML pages with Handlebars expressions, filled with the values you give and rendered by Chromium.',
      ),
    ),
    h(
      'div',
      { class: 'card' },
      h('h2', {}, 'Template syntax'),
      h(
        'table',
        { class: 'cheats' },
        h(
          'tbody',
          {},
          row('{{title}}', 'A value, HTML-escaped.'),
          row('{{{body}}}', 'A value as raw HTML. Only for trusted markup.'),
          row('{{customer.name}}', 'A value inside an object.'),
          row(
            '{{#each items}}{{name}}{{/each}}',
            'Repeats for each item of a list. {{this}} is the item, {{@index}} its position.',
          ),
          row(
            '{{#if paid}}…{{else}}…{{/if}}',
            'Shows a part only when a value is set (or not, with {{#unless}}).',
          ),
          row(
            '{{#with customer}}{{name}}{{/with}}',
            'Reads several values of one object.',
          ),
          row(
            '{{../currency}}',
            'A value from the outer level, inside #each or #with.',
          ),
        ),
      ),
      h(
        'p',
        { class: 'muted' },
        'The panel reads these to build the form on the Fill & render tab.',
      ),
    ),
    h(
      'div',
      { class: 'card' },
      h('h2', {}, 'Size and output'),
      h(
        'ul',
        { class: 'plain' },
        h(
          'li',
          {},
          'With no size, the image is cropped to the content, laid out 1024 px wide.',
        ),
        h(
          'li',
          {},
          'Give a width to lay out at that width, or a width and a height for an exact size.',
        ),
        h(
          'li',
          {},
          'Scale 2 gives a sharp image for high-density screens. PDFs can use a paper size instead.',
        ),
        h(
          'li',
          {},
          'Images and fonts must be inline (data: URLs) unless the server allows network access.',
        ),
      ),
    ),
    h(
      'div',
      { class: 'card' },
      h('h2', {}, 'Keys'),
      h(
        'ul',
        { class: 'plain' },
        h(
          'li',
          {},
          'Every key can list, preview and render templates, over HTTP and MCP.',
        ),
        h(
          'li',
          {},
          'Keys allowed to manage templates can also create, edit and delete them.',
        ),
        h('li', {}, 'Only the admin key manages API keys.'),
      ),
    ),
  );
}

// ----------------------------------------------------------- live preview

/** The renderer's viewport width when a request gives none. */
const PREVIEW_WIDTH = 1024;

/**
 * A sandboxed frame without scripts, so filled HTML can't reach the panel.
 * It lays the page out at the renderer's default width and is scaled down to
 * fit, so the preview wraps like the rendered file does.
 */
function previewFrame() {
  const frame = h('iframe', {
    sandbox: '',
    title: 'Preview',
    referrerpolicy: 'no-referrer',
  });
  const box = h('div', { class: 'frame' }, frame);
  new ResizeObserver(() => {
    const scale = Math.min(1, box.clientWidth / PREVIEW_WIDTH);
    frame.style.width = `${PREVIEW_WIDTH}px`;
    frame.style.height = `${box.clientHeight / scale}px`;
    frame.style.transform = `scale(${scale})`;
  }).observe(box);
  box.frame = frame;
  return box;
}

/**
 * Fills `html` with `data` on the server and shows it in the frame.
 * Answers the fields the template reads, or throws its error.
 */
async function preview(box, html, data) {
  const result = await api('templates/preview', {
    method: 'POST',
    body: { html, data },
  });
  box.frame.srcdoc = result.html;
  return result;
}

// ------------------------------------------------------- fill and render

function savedData(id) {
  try {
    return JSON.parse(localStorage.getItem(`templater.data.${id}`) ?? 'null');
  } catch {
    return null;
  }
}

function showUse(content, meta, source) {
  const frame = previewFrame();
  const error = h('p', { class: 'error', hidden: true });
  const form = h('div', { class: 'card' });
  const resultBox = h(
    'div',
    { class: 'result' },
    h('p', { class: 'muted' }, 'Rendered files show up here.'),
  );
  let fields = [];
  let sample = {};
  let data = savedData(meta.id);
  let mode = 'form';

  const refresh = debounce(async () => {
    localStorage.setItem(`templater.data.${meta.id}`, JSON.stringify(data));
    try {
      await preview(frame, source, data);
      error.hidden = true;
    } catch (e) {
      error.textContent = e.message;
      error.hidden = false;
    }
  }, 250);

  function drawForm() {
    const json = h('textarea', {
      class: 'code json',
      spellcheck: false,
      value: JSON.stringify(data, null, 2),
    });
    const jsonError = h('p', { class: 'error', hidden: true });
    json.addEventListener('input', () => {
      try {
        const parsed = JSON.parse(json.value);
        if (
          typeof parsed !== 'object' ||
          Array.isArray(parsed) ||
          parsed === null
        )
          throw new Error('Give an object: { … }');
        data = parsed;
        jsonError.hidden = true;
        refresh();
      } catch (e) {
        jsonError.textContent = e.message;
        jsonError.hidden = false;
      }
    });
    const body =
      mode === 'json'
        ? [json, jsonError]
        : fields.length
          ? fieldInputs(fields, data, refresh)
          : [
              h(
                'p',
                { class: 'muted' },
                'This template reads no values. Use JSON to send some anyway.',
              ),
            ];
    form.replaceChildren(
      h(
        'div',
        { class: 'row' },
        h('h2', {}, 'Values'),
        h('span', { class: 'spacer' }),
        h(
          'nav',
          { class: 'tabs' },
          h(
            'button',
            {
              type: 'button',
              class: mode === 'form' ? 'active' : '',
              onclick: () => ((mode = 'form'), drawForm()),
            },
            'Form',
          ),
          h(
            'button',
            {
              type: 'button',
              class: mode === 'json' ? 'active' : '',
              onclick: () => ((mode = 'json'), drawForm()),
            },
            'JSON',
          ),
        ),
      ),
      ...body,
      h(
        'div',
        { class: 'row' },
        h(
          'button',
          {
            type: 'button',
            class: 'small',
            onclick: () => (
              (data = structuredClone(sample)),
              drawForm(),
              refresh()
            ),
          },
          'Fill with examples',
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'small',
            onclick: () => ((data = {}), drawForm(), refresh()),
          },
          'Clear',
        ),
      ),
    );
  }

  const options = renderOptions();
  const renderButton = h(
    'button',
    { class: 'primary', type: 'button' },
    'Render',
  );
  renderButton.addEventListener('click', async () => {
    renderButton.disabled = true;
    renderButton.textContent = 'Rendering…';
    const started = performance.now();
    try {
      const res = await api('render', {
        method: 'POST',
        raw: true,
        body: { templateId: meta.id, data, ...options.value() },
      });
      showResult(resultBox, res, await res.blob(), performance.now() - started);
      previewTabs.select('result');
    } catch (e) {
      const wait = e.retryAfter ? ` Try again in ${e.retryAfter} s.` : '';
      toast(`${e.message}${wait}`, true);
    } finally {
      renderButton.disabled = false;
      renderButton.textContent = 'Render';
    }
  });

  const previewTabs = switcher({
    live: ['Live preview', h('div', {}, frame, error)],
    result: ['Result', resultBox],
  });

  content.replaceChildren(
    header(meta, 'use'),
    h(
      'div',
      { class: 'split' },
      h(
        'div',
        { class: 'col' },
        form,
        h(
          'div',
          { class: 'card' },
          h('h2', {}, 'Output'),
          options.el,
          h('div', { class: 'row end' }, renderButton),
        ),
      ),
      h('div', { class: 'card' }, previewTabs.el),
    ),
  );

  // The fields and example values come with the first preview.
  preview(frame, source, data ?? {})
    .then((result) => {
      fields = result.fields;
      sample = result.sample;
      if (!data) {
        data = structuredClone(sample);
        refresh();
      }
      drawForm();
    })
    .catch((e) => {
      data ??= {};
      mode = 'json';
      drawForm();
      error.textContent = e.message;
      error.hidden = false;
    });
}

/** Tabs over a few panes; `select(name)` switches. */
function switcher(panes) {
  const nav = h('nav', { class: 'tabs' });
  const holder = h('div', {});
  const select = (name) => {
    for (const button of nav.children)
      button.classList.toggle('active', button.dataset.name === name);
    holder.replaceChildren(panes[name][1]);
  };
  for (const [name, [label]] of Object.entries(panes)) {
    nav.append(
      h(
        'button',
        { type: 'button', 'data-name': name, onclick: () => select(name) },
        label,
      ),
    );
  }
  select(Object.keys(panes)[0]);
  const el = h('div', { class: 'col' }, nav, holder);
  return { el, select };
}

/** Inputs for each field, writing into `target` (mutated in place). */
function fieldInputs(fields, target, changed) {
  return fields.map((field) => {
    const label = (text) =>
      h('span', {}, text, ' ', h('span', { class: 'type' }, field.type));
    switch (field.type) {
      case 'boolean':
        return h(
          'label',
          { class: 'check' },
          h('input', {
            type: 'checkbox',
            checked: Boolean(target[field.name]),
            onchange: (e) => (
              (target[field.name] = e.target.checked),
              changed()
            ),
          }),
          field.name,
        );
      case 'html':
        return h(
          'label',
          {},
          label(field.name),
          h('textarea', {
            rows: 3,
            value: stringOf(target[field.name]),
            oninput: (e) => ((target[field.name] = e.target.value), changed()),
          }),
        );
      case 'object': {
        if (
          typeof target[field.name] !== 'object' ||
          target[field.name] === null
        )
          target[field.name] = {};
        return h(
          'fieldset',
          {},
          h('legend', {}, field.name),
          fieldInputs(field.fields ?? [], target[field.name], changed),
        );
      }
      case 'list':
        return listInput(field, target, changed);
      default:
        return h(
          'label',
          {},
          label(field.name),
          h('input', {
            type: 'text',
            value: stringOf(target[field.name]),
            oninput: (e) => ((target[field.name] = e.target.value), changed()),
          }),
        );
    }
  });
}

function stringOf(value) {
  if (value === undefined || value === null) return '';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function listInput(field, target, changed) {
  if (!Array.isArray(target[field.name])) target[field.name] = [];
  const items = target[field.name];
  const box = h('fieldset', {});
  const draw = () => {
    box.replaceChildren(
      h(
        'legend',
        {},
        `${field.name} `,
        h('span', { class: 'type' }, `list of ${items.length}`),
      ),
      ...items.map((item, i) => {
        const remove = h(
          'button',
          {
            type: 'button',
            class: 'small danger',
            title: 'Remove',
            onclick: () => (items.splice(i, 1), draw(), changed()),
          },
          '✕',
        );
        if (field.fields?.length) {
          if (typeof item !== 'object' || item === null) items[i] = {};
          return h(
            'div',
            { class: 'item' },
            h('fieldset', {}, fieldInputs(field.fields, items[i], changed)),
            remove,
          );
        }
        return h(
          'div',
          { class: 'item' },
          h('input', {
            type: 'text',
            value: stringOf(item),
            oninput: (e) => ((items[i] = e.target.value), changed()),
          }),
          remove,
        );
      }),
      h(
        'div',
        {},
        h(
          'button',
          {
            type: 'button',
            class: 'small',
            onclick: () => (
              items.push(field.fields?.length ? {} : ''),
              draw(),
              changed()
            ),
          },
          `Add to ${field.name}`,
        ),
      ),
    );
  };
  draw();
  return box;
}

/** The output settings, shaped like POST /render's options. */
function renderOptions() {
  const format = h(
    'select',
    {},
    h('option', { value: 'png' }, 'PNG'),
    h('option', { value: 'webp' }, 'WebP'),
    h('option', { value: 'pdf' }, 'PDF'),
  );
  const width = h('input', { type: 'number', min: 1, placeholder: 'auto' });
  const height = h('input', { type: 'number', min: 1, placeholder: 'auto' });
  const scale = h('input', {
    type: 'number',
    min: 0.5,
    max: 4,
    step: 0.5,
    value: '1',
  });
  const quality = h('input', { type: 'number', min: 1, max: 100, value: '90' });
  const transparent = h('input', { type: 'checkbox' });
  const pageSize = h(
    'select',
    {},
    h('option', { value: '' }, 'Fit content'),
    ...['A3', 'A4', 'A5', 'Letter', 'Legal'].map((s) =>
      h('option', { value: s }, s),
    ),
  );
  const landscape = h('input', { type: 'checkbox' });
  const filename = h('input', { type: 'text', placeholder: 'template name' });

  const forImages = [
    h('label', {}, 'Scale', scale),
    h('label', { class: 'check' }, transparent, 'Transparent'),
  ];
  const forWebp = [h('label', {}, 'Quality', quality)];
  const forPdf = [
    h('label', {}, 'Page size', pageSize),
    h('label', { class: 'check' }, landscape, 'Landscape'),
  ];
  const sync = () => {
    const f = format.value;
    for (const el of forImages) el.hidden = f === 'pdf';
    for (const el of forWebp) el.hidden = f !== 'webp';
    for (const el of forPdf) el.hidden = f !== 'pdf';
  };
  format.addEventListener('change', sync);
  sync();

  const el = h(
    'div',
    { class: 'grid' },
    h('label', {}, 'Format', format),
    h('label', {}, 'Width (px)', width),
    h('label', {}, 'Height (px)', height),
    forImages,
    forWebp,
    forPdf,
    h('label', {}, 'File name', filename),
  );
  const number = (input) =>
    input.value === '' ? undefined : Number(input.value);
  return {
    el,
    value: () => {
      const f = format.value;
      return {
        format: f,
        width: number(width),
        height: number(height),
        filename: filename.value.trim() || undefined,
        ...(f !== 'pdf' && {
          scale: number(scale) ?? 1,
          transparent: transparent.checked,
        }),
        ...(f === 'webp' && { quality: number(quality) ?? 90 }),
        ...(f === 'pdf' && {
          pageSize: pageSize.value || undefined,
          landscape: landscape.checked,
        }),
      };
    },
  };
}

function showResult(box, res, blob, ms) {
  if (state.resultUrl) URL.revokeObjectURL(state.resultUrl);
  const url = (state.resultUrl = URL.createObjectURL(blob));
  const name =
    res.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1] ??
    'render';
  const view =
    blob.type === 'application/pdf'
      ? h('iframe', { class: 'frame', src: url, title: name })
      : h('img', { src: url, alt: name });
  box.replaceChildren(
    h(
      'div',
      { class: 'row' },
      h(
        'a',
        { class: 'button primary', href: url, download: name },
        `Download ${name}`,
      ),
      h(
        'span',
        { class: 'muted' },
        `${formatBytes(blob.size)} in ${(ms / 1000).toFixed(1)} s`,
      ),
    ),
    view,
  );
  if (view.tagName === 'IMG') {
    view.addEventListener('load', () => {
      box.firstChild.append(
        h(
          'span',
          { class: 'muted' },
          `${view.naturalWidth} × ${view.naturalHeight} px`,
        ),
      );
    });
  }
}

// ---------------------------------------------------------------- editor

/** Set by Upload or a dropped file, read when #/new opens. */
let pendingUpload = null;

function showEditor(content, template) {
  const isNew = !template.id;
  const frame = previewFrame();
  const error = h('p', { class: 'error', hidden: true });
  const chips = h('div', { class: 'chips' });
  const name = h('input', {
    type: 'text',
    value: template.name,
    required: true,
    placeholder: 'invoice, social-card, …',
  });
  const code = h('textarea', {
    class: 'code',
    spellcheck: false,
    value: template.html,
  });
  const save = h(
    'button',
    { class: 'primary', type: 'button' },
    isNew ? 'Create' : 'Save',
  );
  let data = (template.id && savedData(template.id)) ?? null;

  const markDirty = () => {
    state.dirty = name.value !== template.name || code.value !== template.html;
  };

  const refresh = debounce(async () => {
    try {
      const result = await preview(frame, code.value, data ?? {});
      if (!data) {
        // No saved values yet: show the template with example values.
        await preview(frame, code.value, result.sample);
      }
      error.hidden = true;
      chips.replaceChildren(
        result.fields.length
          ? h('span', { class: 'muted' }, 'Reads:')
          : h('span', { class: 'muted' }, 'Reads no values.'),
        ...describeFields(result.fields).map((f) => h('code', {}, f)),
      );
    } catch (e) {
      error.textContent = e.message;
      error.hidden = false;
    }
  }, 300);

  code.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault();
      code.setRangeText('  ', code.selectionStart, code.selectionEnd, 'end');
      code.dispatchEvent(new Event('input'));
    }
    if ((e.metaKey || e.ctrlKey) && e.key === 's') {
      e.preventDefault();
      save.click();
    }
  });
  code.addEventListener('input', () => (markDirty(), refresh()));
  name.addEventListener('input', markDirty);

  const load = h(
    'label',
    { class: 'button small' },
    'Replace from file',
    h('input', {
      type: 'file',
      accept: '.html,.htm,.hbs,.handlebars,text/html',
      hidden: true,
      onchange: async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        code.value = await file.text();
        if (!name.value) name.value = nameFromFile(file.name);
        markDirty();
        refresh();
      },
    }),
  );

  save.addEventListener('click', async () => {
    save.disabled = true;
    try {
      if (isNew) {
        const created = await api('templates', {
          method: 'POST',
          body: { name: name.value.trim(), html: code.value },
        });
        state.dirty = false;
        toast(`Created ${created.name}`);
        await loadTemplates();
        location.hash = `#/t/${created.id}`;
      } else {
        const body = {};
        if (name.value.trim() !== template.name) body.name = name.value.trim();
        if (code.value !== template.html) body.html = code.value;
        if (!Object.keys(body).length) {
          toast('Nothing to save');
          return;
        }
        const updated = await api(`templates/${template.id}`, {
          method: 'PATCH',
          body,
        });
        Object.assign(template, updated, { html: code.value });
        state.dirty = false;
        toast(`Saved ${updated.name}`);
        await loadTemplates();
        content.querySelector('h1').textContent = updated.name;
      }
    } catch (e) {
      toast(e.message, true);
    } finally {
      save.disabled = false;
    }
  });

  const top = isNew
    ? h(
        'div',
        { class: 'page-head' },
        h(
          'div',
          { class: 'crumbs' },
          h('a', { href: '#/' }, 'Templates'),
          h('span', {}, '/'),
          h('span', {}, 'New'),
        ),
        h('h1', {}, 'New template'),
        h(
          'p',
          { class: 'muted' },
          'HTML with Handlebars expressions. The preview fills it with example values.',
        ),
      )
    : header(template, 'edit');

  content.replaceChildren(
    top,
    h(
      'div',
      { class: 'split' },
      h(
        'div',
        { class: 'card' },
        h('label', {}, 'Name', name),
        h(
          'div',
          { class: 'row' },
          h('h3', {}, 'HTML'),
          h('span', { class: 'spacer' }),
          load,
        ),
        code,
        h(
          'div',
          { class: 'row' },
          chips,
          h('span', { class: 'spacer' }),
          isNew
            ? h('a', { class: 'button', href: '#/' }, 'Cancel')
            : h('a', { class: 'button', href: `#/t/${template.id}` }, 'Close'),
          save,
        ),
      ),
      h('div', { class: 'card' }, h('h2', {}, 'Preview'), frame, error),
    ),
  );
  markDirty();
  refresh();
  (isNew && !name.value ? name : code).focus();
}

/** `title`, `items[].name`, `customer.name`: one line per value. */
function describeFields(fields, prefix = '') {
  return fields.flatMap((f) => {
    const path = `${prefix}${f.name}`;
    if (f.type === 'list')
      return f.fields?.length
        ? describeFields(f.fields, `${path}[].`)
        : [`${path}[]`];
    if (f.type === 'object')
      return f.fields?.length ? describeFields(f.fields, `${path}.`) : [path];
    return [path];
  });
}

async function startUpload(file) {
  if (!canWrite()) return;
  if (file.size > 5 * 1048576) {
    toast('That file is too large for a template.', true);
    return;
  }
  pendingUpload = { name: nameFromFile(file.name), html: await file.text() };
  if (location.hash === '#/new') {
    lastHash = '';
    await route();
  } else {
    location.hash = '#/new';
  }
}

// --------------------------------------------------------------- API keys

/** `YYYY-MM-DD` in local time, for a date input. */
function toDateInput(value) {
  if (!value) return '';
  const d = new Date(value);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** A key picked to expire on a day stops working at the end of that day. */
function fromDateInput(value) {
  return value ? new Date(`${value}T23:59:59.999`).toISOString() : null;
}

const writes = (key) => (key.permissions ?? []).includes('templates:write');

function keyStatus(key) {
  if (key.revokedAt) return ['Revoked', 'bad'];
  if (key.expiresAt && new Date(key.expiresAt) <= new Date()) {
    return ['Expired', 'bad'];
  }
  return ['Active', 'ok'];
}

async function showKeys(content) {
  let showRevoked = false;
  const tomorrow = toDateInput(Date.now() + 86_400_000);
  const table = h('div', {});
  const created = h('div', {});

  const name = h('input', {
    type: 'text',
    required: true,
    maxlength: 100,
    placeholder: 'billing-service, zapier, …',
  });
  const expires = h('input', { type: 'date', min: tomorrow });
  const manage = h('input', { type: 'checkbox' });
  const createButton = h(
    'button',
    { class: 'primary', type: 'submit' },
    'Create key',
  );
  const form = h(
    'form',
    { class: 'card' },
    h('h2', {}, 'New key'),
    h(
      'div',
      { class: 'row bottom' },
      h('label', { class: 'grow' }, 'Name', name),
      h(
        'label',
        {},
        h(
          'span',
          {},
          'Expires on ',
          h('span', { class: 'type' }, 'leave empty for never'),
        ),
        expires,
      ),
      h(
        'label',
        {
          class: 'check toggle',
          title: 'Create, edit and delete templates, over HTTP and MCP',
        },
        manage,
        'Can manage templates',
      ),
      createButton,
    ),
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    createButton.disabled = true;
    try {
      const key = await api('api-keys', {
        method: 'POST',
        body: {
          name: name.value.trim(),
          ...(expires.value && { expiresAt: fromDateInput(expires.value) }),
          permissions: manage.checked ? ['templates:write'] : [],
        },
      });
      name.value = '';
      expires.value = '';
      manage.checked = false;
      showSecret(created, key);
      await draw();
    } catch (error) {
      toast(error.message, true);
    } finally {
      createButton.disabled = false;
    }
  });

  async function draw() {
    const keys = await api('api-keys');
    const visible = keys.filter((k) => showRevoked || !k.revokedAt);
    const revokedCount = keys.length - keys.filter((k) => !k.revokedAt).length;
    table.replaceChildren(
      h(
        'div',
        { class: 'card' },
        h(
          'div',
          { class: 'row' },
          h('h2', {}, 'Keys'),
          h('span', { class: 'spacer' }),
          revokedCount
            ? h(
                'label',
                { class: 'check' },
                h('input', {
                  type: 'checkbox',
                  checked: showRevoked,
                  onchange: (e) => (
                    (showRevoked = e.target.checked),
                    void draw()
                  ),
                }),
                `Show revoked (${revokedCount})`,
              )
            : null,
        ),
        visible.length
          ? h(
              'table',
              { class: 'keys' },
              h(
                'thead',
                {},
                h(
                  'tr',
                  {},
                  ...[
                    'Name',
                    'Id',
                    'Created',
                    'Expires',
                    'Templates',
                    'Status',
                    '',
                  ].map((t) => h('th', {}, t)),
                ),
              ),
              h('tbody', {}, visible.map(keyRow)),
            )
          : h('p', { class: 'muted' }, 'No keys yet. Create one above.'),
      ),
    );
  }

  function keyRow(key) {
    const [status, tone] = keyStatus(key);
    if (key.revokedAt) {
      return h(
        'tr',
        { class: 'revoked' },
        h('td', {}, key.name),
        h('td', {}, h('code', {}, key.id)),
        h('td', {}, formatDate(key.createdAt)),
        h('td', {}, key.expiresAt ? formatDate(key.expiresAt) : 'Never'),
        h('td', {}, writes(key) ? 'Manage' : 'Render only'),
        h(
          'td',
          {},
          h(
            'span',
            {
              class: `badge ${tone}`,
              title: `Revoked ${formatDate(key.revokedAt)}`,
            },
            status,
          ),
        ),
        h('td', {}),
      );
    }
    const nameInput = h('input', {
      type: 'text',
      value: key.name,
      maxlength: 100,
    });
    const expiryInput = h('input', {
      type: 'date',
      min: tomorrow,
      value: toDateInput(key.expiresAt),
    });
    const manageInput = h('input', {
      type: 'checkbox',
      checked: writes(key),
      title: 'Can create, edit and delete templates',
    });
    const save = h(
      'button',
      { type: 'button', class: 'small primary', disabled: true },
      'Save',
    );
    const changed = () =>
      nameInput.value.trim() !== key.name ||
      expiryInput.value !== toDateInput(key.expiresAt) ||
      manageInput.checked !== writes(key);
    const sync = () => (save.disabled = !changed() || !nameInput.value.trim());
    nameInput.addEventListener('input', sync);
    expiryInput.addEventListener('input', sync);
    manageInput.addEventListener('change', sync);
    save.addEventListener('click', async () => {
      const body = {};
      if (nameInput.value.trim() !== key.name)
        body.name = nameInput.value.trim();
      if (expiryInput.value !== toDateInput(key.expiresAt)) {
        body.expiresAt = fromDateInput(expiryInput.value);
      }
      if (manageInput.checked !== writes(key)) {
        body.permissions = manageInput.checked ? ['templates:write'] : [];
      }
      save.disabled = true;
      try {
        await api(`api-keys/${key.id}`, { method: 'PATCH', body });
        toast(`Saved ${body.name ?? key.name}`);
        await draw();
      } catch (error) {
        toast(error.message, true);
        sync();
      }
    });
    const revoke = h(
      'button',
      { type: 'button', class: 'small danger' },
      'Revoke',
    );
    revoke.addEventListener('click', async () => {
      const ok = await ask(
        `Revoke "${key.name}"? Anything using this key stops working right away. This cannot be undone.`,
        'Revoke',
      );
      if (!ok) return;
      try {
        await api(`api-keys/${key.id}`, { method: 'DELETE' });
        toast(`Revoked ${key.name}`);
        await draw();
      } catch (error) {
        toast(error.message, true);
      }
    });
    return h(
      'tr',
      {},
      h('td', {}, nameInput),
      h('td', {}, h('code', {}, key.id)),
      h('td', {}, formatDate(key.createdAt)),
      h(
        'td',
        {},
        h(
          'div',
          { class: 'row' },
          expiryInput,
          h(
            'button',
            {
              type: 'button',
              class: 'small ghost',
              title: 'Never expires',
              onclick: () => ((expiryInput.value = ''), sync()),
            },
            'Never',
          ),
        ),
      ),
      h('td', {}, h('label', { class: 'check' }, manageInput, 'Manage')),
      h('td', {}, h('span', { class: `badge ${tone}` }, status)),
      h('td', {}, h('div', { class: 'row end' }, save, revoke)),
    );
  }

  content.replaceChildren(
    h(
      'div',
      { class: 'page-head' },
      h('h1', {}, 'API keys'),
      h(
        'p',
        { class: 'muted' },
        'Every key can list, preview and render templates. Tick "Can manage templates" to also let a key create, edit and delete them, for example for an AI agent over MCP. Only the admin key manages keys.',
      ),
    ),
    form,
    created,
    table,
  );
  await draw();
}

/** The whole key, shown once right after it's created. */
function showSecret(box, key) {
  const value = h('input', {
    type: 'text',
    readonly: true,
    value: key.key,
    class: 'code',
  });
  value.style.fontFamily = 'ui-monospace, Menlo, Consolas, monospace';
  box.replaceChildren(
    h(
      'div',
      { class: 'card secret' },
      h('h2', {}, `Key for ${key.name}`),
      h(
        'p',
        {},
        'Copy it now: it is shown only once and cannot be recovered. Create a new key if you lose it.',
      ),
      h(
        'div',
        { class: 'row' },
        h('div', { class: 'spacer' }, value),
        h(
          'button',
          {
            type: 'button',
            class: 'primary',
            onclick: () =>
              navigator.clipboard
                .writeText(key.key)
                .then(() => toast('Key copied')),
          },
          'Copy',
        ),
        h(
          'button',
          { type: 'button', onclick: () => box.replaceChildren() },
          'Done',
        ),
      ),
    ),
  );
  value.select();
}

// ------------------------------------------------------------------ start

$('sign-in-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const button = e.target.querySelector('button');
  button.disabled = true;
  try {
    await signIn($('key').value.trim(), $('remember').checked);
  } catch (error) {
    $('sign-in-error').textContent =
      error.status === 401 ? 'That key was not accepted.' : error.message;
    $('sign-in-error').hidden = false;
  } finally {
    button.disabled = false;
  }
});
hydrateIcons();

// The side menu shrinks to icons; the choice is kept on this device.
const RAIL_STORAGE = 'templater.railCollapsed';
function setRailCollapsed(collapsed) {
  $('app').classList.toggle('rail-collapsed', collapsed);
  const toggle = $('collapse-rail');
  toggle.setAttribute('aria-expanded', String(!collapsed));
  const label = collapsed ? 'Expand menu' : 'Collapse menu';
  toggle.title = label;
  toggle.querySelector('.label').textContent = label;
  localStorage.setItem(RAIL_STORAGE, collapsed ? '1' : '0');
}
setRailCollapsed(localStorage.getItem(RAIL_STORAGE) === '1');
$('collapse-rail').addEventListener('click', () =>
  setRailCollapsed(!$('app').classList.contains('rail-collapsed')),
);
$('account').addEventListener('click', () =>
  openMenu($('account'), [
    {
      label: 'Copy API address',
      icon: 'link',
      onSelect: () => copy(API.href, 'API address'),
    },
    {
      label: 'Copy MCP address',
      icon: 'link',
      onSelect: () => copy(new URL('mcp', API).href, 'MCP address'),
    },
    '-',
    { label: 'Sign out', icon: 'logout', onSelect: () => signOut() },
  ]),
);
$('new').addEventListener('click', () =>
  openMenu($('new'), [
    {
      label: 'Blank template',
      icon: 'file',
      onSelect: () => (location.hash = '#/new'),
    },
    {
      label: 'Upload HTML file…',
      icon: 'upload',
      onSelect: () => $('upload').click(),
    },
  ]),
);
document.addEventListener('click', (e) => {
  const menu = $('menu');
  if (menu.hidden || menu.contains(e.target)) return;
  if (menu.anchor?.contains(e.target)) return;
  closeMenu();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeMenu();
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(
    document.activeElement?.tagName ?? '',
  );
  if (e.key === '/' && !typing && state.me && !$('list-pane').hidden) {
    e.preventDefault();
    $('search').focus();
  }
});
window.addEventListener('resize', closeMenu);
$('search').addEventListener('input', drawList);
$('upload').addEventListener('change', (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (file) void startUpload(file);
});
window.addEventListener('hashchange', route);
window.addEventListener('beforeunload', (e) => {
  if (state.dirty) e.preventDefault();
});
document.addEventListener('dragover', (e) => {
  if (!canWrite()) return;
  e.preventDefault();
  document.body.classList.add('drop');
});
document.addEventListener('dragleave', (e) => {
  if (e.relatedTarget === null) document.body.classList.remove('drop');
});
document.addEventListener('drop', (e) => {
  document.body.classList.remove('drop');
  if (!canWrite()) return;
  e.preventDefault();
  const file = e.dataTransfer.files[0];
  if (file) void startUpload(file);
});

if (state.key) {
  api('me')
    .then(async (me) => {
      state.me = me;
      await showApp();
    })
    .catch((error) =>
      signOut(error.status === 401 ? undefined : error.message),
    );
} else {
  signOut();
}
