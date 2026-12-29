const BASE = '/api';
const nativeFetch = window.fetch.bind(window);
window.fetch = (input, init = {}) => {
  const method = (init.method || 'GET').toUpperCase();
  const url = typeof input === 'string' ? input : input.url;
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && new URL(url, location.href).origin === location.origin) {
    const csrf = document.cookie.split('; ').find(item => item.startsWith('spawnwp_csrf='));
    init.headers = new Headers(init.headers || {});
    if (csrf) init.headers.set('X-CSRF-Token', decodeURIComponent(csrf.split('=').slice(1).join('=')));
  }
  return nativeFetch(input, init);
};
const dbCache = {};   // name -> {size_mb, tables}
const projectSignatures = {}; // name -> last structural/status payload
let BLUEPRINTS = [];
let SYS_BUSY = false; // true when a build is running / high load (guardrail)
let DEPLOY_ACTIVE = false;
let PLATFORM = {};
let UPDATE_RUNNING = false;
let REAUTH_PROMISE = null;
const PHP_SWITCH_ACTIVE = new Set();
const DESTROYING = new Set();     // sites whose destroy log is still streaming
let PROJECT_FILTER = '';          // current Manage search query (lowercased)

// ── Collapse (per-site, remembered) ───────────────────────────────────────────
const COLLAPSE_KEY = 'spawnwp_collapsed_sites';
function collapsedSet() {
  try { return new Set(JSON.parse(localStorage.getItem(COLLAPSE_KEY) || '[]')); }
  catch (e) { return new Set(); }
}
function saveCollapsed(set) {
  try { localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...set])); } catch (e) { /* ignore */ }
}
// Reflect a card's collapsed state on its clickable title (a11y: aria-expanded).
function setTitleExpanded(name) {
  const title = document.querySelector(`#card-${name} .card-title`);
  const card = document.getElementById(`card-${name}`);
  if (title && card) title.setAttribute('aria-expanded', card.classList.contains('collapsed') ? 'false' : 'true');
}
function applyCollapsed(name) {
  const card = document.getElementById(`card-${name}`);
  if (card) card.classList.toggle('collapsed', collapsedSet().has(name));
  setTitleExpanded(name);
}
function toggleCollapse(name) {
  const card = document.getElementById(`card-${name}`);
  if (!card) return;
  const set = collapsedSet();
  const collapsed = card.classList.toggle('collapsed');
  if (collapsed) set.add(name); else set.delete(name);
  saveCollapsed(set);
  setTitleExpanded(name);
}
// The site-name row is the toggle: activate it with Enter/Space too.
function collapseKey(event, name) {
  if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
    event.preventDefault();
    toggleCollapse(name);
  }
}
function collapseAll() {
  const set = collapsedSet();
  document.querySelectorAll('#projects-list .card').forEach(c => {
    c.classList.add('collapsed');
    const name = c.id.replace('card-', '');
    set.add(name);
    setTitleExpanded(name);
  });
  saveCollapsed(set);
}
function expandAll() {
  const set = collapsedSet();
  document.querySelectorAll('#projects-list .card').forEach(c => {
    c.classList.remove('collapsed');
    const name = c.id.replace('card-', '');
    set.delete(name);
    setTitleExpanded(name);
  });
  saveCollapsed(set);
}

// ── Grouping (manual per-site label, stored server-side in the site's .env) ────
const GROUPBY_KEY = 'spawnwp_group_by';          // 'none' | 'group'
const GROUPS_COLLAPSE_KEY = 'spawnwp_collapsed_groups';
const UNGROUPED = 'Ungrouped';
let GROUP_NAMES = [];   // known labels, for the datalist

function groupBy() {
  try { return localStorage.getItem(GROUPBY_KEY) === 'group' ? 'group' : 'none'; }
  catch (e) { return 'none'; }
}
function setGroupBy(mode) {
  try { localStorage.setItem(GROUPBY_KEY, mode === 'group' ? 'group' : 'none'); } catch (e) { /* ignore */ }
  loadProjects();
}
function collapsedGroups() {
  try { return new Set(JSON.parse(localStorage.getItem(GROUPS_COLLAPSE_KEY) || '[]')); }
  catch (e) { return new Set(); }
}
// The label is never interpolated into an inline handler (a hand-edited .env
// could carry quotes): handlers read it back from the section's dataset.
function toggleGroupFromEl(el) {
  const section = el.closest('.group-section');
  if (!section) return;
  const label = section.dataset.group;
  const set = collapsedGroups();
  const collapsed = section.classList.toggle('collapsed');
  if (collapsed) set.add(label); else set.delete(label);
  try { localStorage.setItem(GROUPS_COLLAPSE_KEY, JSON.stringify([...set])); } catch (e) { /* ignore */ }
  el.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
}
function groupKeyFromEl(event, el) {
  if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
    event.preventDefault();
    toggleGroupFromEl(el);
  }
}

// Arrange the existing cards into group sections. Cards are MOVED (appendChild),
// never re-created: that preserves each card's output box and WP-CLI console.
function layoutProjects(projects) {
  const el = document.getElementById('projects-list');
  if (!el) return;
  const mode = groupBy();

  if (mode === 'none') {
    el.querySelectorAll('.group-section').forEach(section => {
      section.querySelectorAll('.card').forEach(card => el.appendChild(card));
      section.remove();
    });
    for (const p of projects) {
      const card = document.getElementById(`card-${p.name}`);
      if (card) el.appendChild(card);   // restore API order
    }
    return;
  }

  const collapsed = collapsedGroups();
  const buckets = new Map();
  for (const p of projects) {
    const label = (p.group || '').trim() || UNGROUPED;
    if (!buckets.has(label)) buckets.set(label, []);
    buckets.get(label).push(p);
  }
  // Named groups A→Z, "Ungrouped" always last.
  const labels = [...buckets.keys()].filter(l => l !== UNGROUPED).sort((a, b) => a.localeCompare(b));
  if (buckets.has(UNGROUPED)) labels.push(UNGROUPED);

  const sectionFor = label =>
    [...el.querySelectorAll('.group-section')].find(s => s.dataset.group === label);

  for (const label of labels) {
    let section = sectionFor(label);
    if (!section) {
      section = document.createElement('section');
      section.className = 'group-section';
      section.dataset.group = label;   // set as a property: never HTML-parsed
      section.innerHTML = `<div class="group-head" role="button" tabindex="0" aria-expanded="true"
          title="Collapse / expand this group"
          onclick="toggleGroupFromEl(this)" onkeydown="groupKeyFromEl(event, this)">
          <span class="collapse-toggle" aria-hidden="true">▾</span>
          <span class="group-name">${esc(label)}</span>
          <span class="group-count"></span>
        </div>`;
      if (collapsed.has(label)) section.classList.add('collapsed');
    }
    el.appendChild(section);   // (re)order sections
    // The heading carries the group's colour too — that's what makes a long list
    // scannable at a glance.
    const color = buckets.get(label)[0].group_color || 0;
    section.classList.remove('group-c1', 'group-c2', 'group-c3', 'group-c4', 'group-c5', 'group-c6');
    if (color) section.classList.add(`group-c${color}`);
    section.querySelector('.group-count').textContent =
      `${buckets.get(label).length} site${buckets.get(label).length === 1 ? '' : 's'}`;
    section.querySelector('.group-head').setAttribute(
      'aria-expanded', section.classList.contains('collapsed') ? 'false' : 'true');
    for (const p of buckets.get(label)) {
      const card = document.getElementById(`card-${p.name}`);
      if (card) section.appendChild(card);   // moves the card, keeping its state
    }
  }
  // Drop group sections that no longer have any site.
  el.querySelectorAll('.group-section').forEach(section => {
    if (!labels.includes(section.dataset.group)) {
      section.querySelectorAll('.card').forEach(card => card.remove());
      section.remove();
    }
  });
}

// ── Group chip: the label IS the editor ───────────────────────────────────────
// Click the chip beside the status badge and it turns into an input, in place.
// Nothing here touches the output box: that is the site's log console, and its
// "output" header / copy icon are meaningless around a form.

// Cards being edited: loadProjects must not re-render them, or a 1.5s poll would
// wipe the input from under the user's fingers (same guard idea as DESTROYING).
const EDITING_GROUP = new Set();

function groupChip(p) {
  const color = p.group_color ? ` group-c${p.group_color}` : '';
  return p.group
    ? `<button class="badge badge-group${color}" type="button" title="Click to edit this site's group"
         onclick="editGroup('${p.name}')">🏷 ${esc(p.group)}</button>`
    : `<button class="badge badge-group badge-group-empty" type="button" title="Put this site in a group"
         onclick="editGroup('${p.name}')">＋ Group</button>`;
}

function editGroup(name) {
  const card = document.getElementById(`card-${name}`);
  const chip = card && card.querySelector('.badge-group');
  if (!chip || EDITING_GROUP.has(name)) return;
  const current = (card.dataset.group || '').trim();
  const currentColor = parseInt(card.dataset.groupColor || '0', 10) || 0;
  EDITING_GROUP.add(name);

  const editor = document.createElement('span');
  editor.className = 'group-edit';

  const input = document.createElement('input');
  input.type = 'text';
  input.value = current;
  input.placeholder = 'e.g. Client A';
  input.setAttribute('list', 'group-names');
  input.maxLength = 32;
  editor.appendChild(input);

  // Swatches apply instantly (no Save) — but only to a group that exists: you
  // cannot colour a label that hasn't been saved yet.
  const swatches = document.createElement('span');
  swatches.className = 'group-swatches';
  if (current) {
    for (let c = 0; c <= 6; c++) {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = `swatch${c ? ` group-c${c}` : ' swatch-none'}${c === currentColor ? ' selected' : ''}`;
      dot.title = c ? `Colour ${c}` : 'No colour';
      dot.onmousedown = e => e.preventDefault();   // keep focus: don't blur-save
      dot.onclick = () => setGroupColor(current, c, name);
      swatches.appendChild(dot);
    }
  } else {
    swatches.className += ' group-swatches-hint';
    swatches.textContent = 'name the group first to colour it';
  }
  editor.appendChild(swatches);

  // Invalidate the cached signature: closing the editor usually leaves the
  // project data unchanged (cancel, or a save with no edit), and loadProjects
  // only re-renders on a changed signature — without this the editor would stay
  // open forever and the chip would never come back.
  const done = () => {
    EDITING_GROUP.delete(name);
    delete projectSignatures[name];
    loadProjects();
  };
  let closed = false;
  const save = async () => {
    if (closed) return;
    closed = true;
    const value = input.value.trim();
    if (value === current) { done(); return; }
    try {
      const res = await fetch(`${BASE}/group/${encodeURIComponent(name)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ group: value }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || res.statusText);
      showToast(data.group ? `"${name}" moved to “${data.group}”` : `"${name}" removed from its group`);
    } catch (e) {
      showToast(e.message, true);
    }
    done();
  };
  input.onkeydown = e => {
    if (e.key === 'Enter') { e.preventDefault(); save(); }
    if (e.key === 'Escape') { e.preventDefault(); closed = true; done(); }   // cancel
  };
  input.onblur = save;

  chip.replaceWith(editor);
  input.focus();
  input.select();
}

async function setGroupColor(group, color, name) {
  try {
    const res = await fetch(`${BASE}/group-colors`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ group, color }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || res.statusText);
  } catch (e) {
    showToast(e.message, true);
  }
  EDITING_GROUP.delete(name);
  delete projectSignatures[name];   // re-clicking the current colour changes nothing: force the redraw
  loadProjects();
}

// Deploy page: it never lists projects, so fetch just the labels for the datalist.
async function loadGroupNames() {
  try {
    const res = await fetch(`${BASE}/projects`, { cache: 'no-store' });
    if (res.ok) refreshGroupNames(await res.json());
  } catch (e) { /* the field still works as free text */ }
}

// Keep the datalist in sync with the labels actually in use.
function refreshGroupNames(projects) {
  GROUP_NAMES = [...new Set(projects.map(p => (p.group || '').trim()).filter(Boolean))].sort();
  const list = document.getElementById('group-names');
  if (list) list.innerHTML = GROUP_NAMES.map(g => `<option value="${esc(g)}"></option>`).join('');
}

// ── Filter (text search over name / URL / blueprint / group) ──────────────────
function filterProjects(query) {
  PROJECT_FILTER = (query || '').trim().toLowerCase();
  applyProjectFilter();
}
function applyProjectFilter() {
  const el = document.getElementById('projects-list');
  if (!el) return;
  const q = PROJECT_FILTER;
  let visible = 0;
  el.querySelectorAll('.card').forEach(c => {
    const hit = !q || (c.dataset.filter || '').includes(q);
    c.classList.toggle('filtered-out', !hit);
    if (hit) visible++;
  });
  // A group whose sites are all filtered out disappears with them.
  el.querySelectorAll('.group-section').forEach(section => {
    const shown = section.querySelectorAll('.card:not(.filtered-out)').length;
    section.classList.toggle('filtered-out', shown === 0);
  });
  let hint = document.getElementById('projects-nomatch');
  const hasCards = el.querySelector('.card') !== null;
  if (q && hasCards && visible === 0) {
    if (!hint) {
      hint = document.createElement('p');
      hint.id = 'projects-nomatch';
      hint.className = 'projects-notice';
      el.appendChild(hint);
    }
    hint.textContent = `No sites match “${q}”.`;
  } else if (hint) {
    hint.remove();
  }
}

function webauthnB64(value) {
  const encoded = btoa(String.fromCharCode(...new Uint8Array(value)));
  return encoded.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function webauthnBytes(value) {
  value = value.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(value), character => character.charCodeAt(0));
}
function preparePublicKey(options) {
  options.challenge = webauthnBytes(options.challenge);
  if (options.allowCredentials) options.allowCredentials.forEach(item => { item.id = webauthnBytes(item.id); });
  return options;
}
function serializeCredential(value) {
  return {
    id: value.id, rawId: webauthnB64(value.rawId), type: value.type,
    authenticatorAttachment: value.authenticatorAttachment,
    clientExtensionResults: value.getClientExtensionResults(),
    response: {
      clientDataJSON: webauthnB64(value.response.clientDataJSON),
      authenticatorData: webauthnB64(value.response.authenticatorData),
      signature: webauthnB64(value.response.signature),
      userHandle: value.response.userHandle ? webauthnB64(value.response.userHandle) : null,
    },
  };
}
// Registration (create) flavours: convert user.id + excludeCredentials, and
// serialize the attestation response (not the authentication assertion).
function prepareCreationPublicKey(options) {
  options.challenge = webauthnBytes(options.challenge);
  if (options.user) options.user.id = webauthnBytes(options.user.id);
  if (options.excludeCredentials) options.excludeCredentials.forEach(item => { item.id = webauthnBytes(item.id); });
  return options;
}
function serializeAttestation(value) {
  return {
    id: value.id, rawId: webauthnB64(value.rawId), type: value.type,
    authenticatorAttachment: value.authenticatorAttachment,
    clientExtensionResults: value.getClientExtensionResults(),
    response: {
      clientDataJSON: webauthnB64(value.response.clientDataJSON),
      attestationObject: webauthnB64(value.response.attestationObject),
      transports: value.response.getTransports ? value.response.getTransports() : [],
    },
  };
}
function passkeyErrorMessage(error) {
  const name = error && error.name;
  if (name === 'NotAllowedError') return "Passkey creation was cancelled or timed out. Complete the browser's security prompt; if this computer has no Windows Hello/PIN, set one up or use your phone or a security key.";
  if (name === 'SecurityError') return 'Passkeys need a valid HTTPS address.';
  if (name === 'InvalidStateError') return 'This passkey is already registered on this device.';
  if (name === 'NotSupportedError') return 'This browser or device cannot create this passkey. Try Microsoft Edge or Google Chrome.';
  return (error && error.message) || String(error);
}

function reauthDialog() {
  let dialog = document.getElementById('reauth-dialog');
  if (dialog) return dialog;
  dialog = document.createElement('dialog');
  dialog.id = 'reauth-dialog';
  dialog.innerHTML = `<div class="reauth-card"><div class="section-title">Security confirmation</div><h2>Confirm your identity</h2><p>This sensitive action requires a recent sign-in. Use your Passkey or confirm with the password and authenticator code used for cockpit access.</p><p class="reauth-error" id="reauth-error" aria-live="polite"></p><div class="reauth-actions"><button class="btn-primary" id="reauth-passkey" type="button">Confirm with Passkey</button><button class="btn-neutral" id="reauth-cancel" type="button">Cancel</button></div><div class="reauth-fallback"><label>Password<input id="reauth-password" type="password" autocomplete="current-password"></label><label>Authenticator code or recovery code<input id="reauth-second" inputmode="numeric" autocomplete="one-time-code"></label><button class="btn-neutral" id="reauth-fallback-submit" type="button">Confirm with password</button></div></div>`;
  document.body.appendChild(dialog);
  return dialog;
}

function requestRecentAuthentication() {
  if (REAUTH_PROMISE) return REAUTH_PROMISE;
  REAUTH_PROMISE = new Promise((resolve, reject) => {
    const dialog = reauthDialog();
    const passkey = document.getElementById('reauth-passkey');
    const error = document.getElementById('reauth-error');
    const finish = failure => {
      dialog.close();
      REAUTH_PROMISE = null;
      failure ? reject(failure) : resolve();
    };
    error.textContent = '';
    passkey.disabled = false;
    passkey.textContent = 'Confirm with Passkey';
    document.getElementById('reauth-cancel').onclick = () => finish(new Error('Action cancelled'));
    const fallbackButton = document.getElementById('reauth-fallback-submit');
    fallbackButton.onclick = async () => {
      const password = document.getElementById('reauth-password').value;
      const secondFactor = document.getElementById('reauth-second').value;
      if (!password || !secondFactor) { error.textContent = 'Enter your password and authenticator or recovery code.'; return; }
      fallbackButton.disabled = true; fallbackButton.textContent = 'Confirming…';
      try {
        const response = await fetch(`${BASE}/auth/reauth/fallback`, { method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({password, second_factor: secondFactor}) });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.detail || 'Identity confirmation failed');
        finish();
      } catch (failure) { error.textContent = failure.message || String(failure); }
      finally { fallbackButton.disabled = false; fallbackButton.textContent = 'Confirm with password'; }
    };
    passkey.onclick = async () => {
      if (!window.PublicKeyCredential) {
        error.textContent = 'This browser cannot use Passkeys. Sign out and use password + authenticator.';
        return;
      }
      passkey.disabled = true;
      passkey.textContent = 'Waiting for Passkey…';
      try {
        const startResponse = await fetch(`${BASE}/auth/reauth/start`, { method: 'POST' });
        const start = await startResponse.json();
        if (!startResponse.ok) throw new Error(start.detail || 'Unable to start identity confirmation');
        const credential = await navigator.credentials.get({ publicKey: preparePublicKey(start.publicKey) });
        if (!credential) throw new Error('Passkey confirmation was cancelled');
        const endResponse = await fetch(`${BASE}/auth/reauth/finish`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ceremony: start.ceremony, credential: serializeCredential(credential) }),
        });
        const end = await endResponse.json();
        if (!endResponse.ok) throw new Error(end.detail || 'Identity confirmation failed');
        finish();
      } catch (failure) {
        error.textContent = failure.message || String(failure);
        passkey.disabled = false;
        passkey.textContent = 'Try Passkey again';
      }
    };
    dialog.oncancel = event => { event.preventDefault(); finish(new Error('Action cancelled')); };
    dialog.showModal();
  });
  return REAUTH_PROMISE;
}

async function sensitiveFetch(url, options) {
  let response = await fetch(url, options);
  if (response.status !== 403) return response;
  const payload = await response.clone().json().catch(() => ({}));
  if (!String(payload.detail || '').startsWith('Recent authentication required')) return response;
  await requestRecentAuthentication();
  return fetch(url, options);
}

async function loadPlatform() {
  try {
    PLATFORM = await fetch(`${BASE}/platform`, { cache: 'no-store' }).then(response => response.json());
    const domain = document.getElementById('domain-preview');
    if (domain) domain.textContent = PLATFORM.domain || 'domain';
  } catch (error) { /* keep neutral placeholders */ }
}

function blockedIfBusy() {
  if (SYS_BUSY) {
    showToast('System under load: action blocked, try again shortly', true);
    return true;
  }
  return false;
}

const newName = document.getElementById('new-name');
if (newName) newName.addEventListener('input', e => {
  document.getElementById('name-preview').textContent = e.target.value || 'site-name';
  e.target.classList.remove('input-error');
  const help = document.getElementById('new-name-help');
  help.classList.remove('input-error');
  help.textContent = 'Lowercase letters, numbers and hyphens only; no spaces. Maximum 31 characters.';
});

// Per-blueprint deploy time on a ready image; development adds wp.org plugin installs.
const BLUEPRINT_TIMES = { clean: '~35 sec', demo: '~35 sec', development: '~1–2 min' };
let PHP_IMAGES = null;   // PHP versions whose image is already built; null = unknown
let PHP_IMAGE_CATALOG = [];

function blueprintTime(id) {
  const item = BLUEPRINTS.find(candidate => candidate.id === id);
  if (item && item.schema_version === 2) {
    // Content blueprints replay a captured payload: ~1 min base + ~1 min/GB.
    return `~${1 + Math.ceil((item.payload?.bytes || 0) / 1024 ** 3)} min`;
  }
  return BLUEPRINT_TIMES[id] || '~35 sec';
}

function humanBytes(bytes) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

async function loadBlueprints() {
  const select = document.getElementById('new-blueprint');
  const button = document.getElementById('btn-create');
  const catalog = document.getElementById('blueprint-catalog');
  if (!select || !catalog) return;
  // Built images are only needed for the expected-time estimate: never block on them.
  fetch(`${BASE}/images`, { cache: 'no-store' }).then(r => r.json())
    // De-duplicated: one PHP version can now have several images (one per pinned
    // WordPress version), and this list is only asked "is PHP x.y built at all?".
    .then(data => { PHP_IMAGE_CATALOG = data.images || []; PHP_IMAGES = [...new Set(PHP_IMAGE_CATALOG.map(img => img.php_version))]; updateExpectedTime(); })
    .catch(() => {});
  try {
    const response = await fetch(`${BASE}/blueprints`, { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = await response.json();
    BLUEPRINTS = payload.blueprints || [];
    if (!BLUEPRINTS.length) throw new Error('No valid blueprints available');
    select.value = BLUEPRINTS.some(item => item.id === 'development') ? 'development' : BLUEPRINTS[0].id;
    const renderCard = item => {
      const isCaptured = item.schema_version === 2;
      const phpFact = `PHP ${item.php.allowed.map(version => version === '7.4' ? '7.4 legacy' : esc(version)).join(', ')}`;
      const facts = isCaptured
        ? [esc(item.source), humanBytes(item.payload.bytes),
           esc(['plugins', 'themes', 'uploads', 'database'].filter(key => item.capture[key]).join(' · ')), phpFact]
        : [esc(item.source), item.debug ? 'debug on' : 'debug off', esc(item.content_preset), phpFact];
      const premiumCount = isCaptured && item.premium_plugins ? item.premium_plugins.length : 0;
      const premium = premiumCount
        ? `<div class="blueprint-warning">⚠ ${premiumCount} premium/custom plugin${premiumCount === 1 ? '' : 's'} may need new license keys</div>` : '';
      return `<label class="blueprint-option" data-blueprint="${esc(item.id)}">
      <input type="radio" name="blueprint-choice" value="${esc(item.id)}">
      <div class="blueprint-option-head"><h2>${esc(item.name)}</h2><span class="badge badge-gray">${esc(item.version)}</span></div>
      <p>${esc(item.description)}</p>
      <div class="blueprint-time"><span class="badge badge-green">${item.id === 'development' || isCaptured ? '⏱' : '⚡'} ${esc(blueprintTime(item.id))}</span>${item.id === 'development' ? '<small class="field-help" style="margin:0">installs plugins from wp.org</small>' : ''}</div>
      ${premium}
      <div class="blueprint-facts">${facts.map(fact => `<span>${fact}</span>`).join('')}</div>
    </label>`;
    };
    const renderGroup = (title, items) => items.length
      ? `<section class="blueprint-group" aria-label="${esc(title)}"><h2 class="blueprint-group-title">${esc(title)}</h2><div class="blueprint-grid">${items.map(renderCard).join('')}</div></section>`
      : '';
    const builtIn = BLUEPRINTS.filter(item => item.source === 'built-in');
    const captured = BLUEPRINTS.filter(item => item.source === 'custom' && item.schema_version === 2);
    const customManifests = BLUEPRINTS.filter(item => item.source === 'custom' && item.schema_version === 1);
    const capturedGroup = captured.length
      ? renderGroup('Your blueprints', captured)
      : `<section class="blueprint-group" aria-label="Your blueprints"><h2 class="blueprint-group-title">Your blueprints</h2><p class="blueprint-empty">Capture a configured site from <a href="/system">System → Blueprint capture</a> to reuse it here.</p></section>`;
    catalog.innerHTML = [
      renderGroup('SpawnWP blueprints', builtIn),
      capturedGroup,
      renderGroup('Custom manifests', customManifests),
    ].join('');
    catalog.querySelectorAll('.blueprint-option').forEach(option => option.addEventListener('click', () => selectBlueprint(option.dataset.blueprint)));
    document.getElementById('new-php').addEventListener('change', () => { refreshWordpressCompat(); updateExpectedTime(); });
    document.getElementById('new-lifetime').addEventListener('change', updateExpectedTime);
    document.getElementById('new-wordpress').addEventListener('change', refreshWordpressCompat);
    selectBlueprint(select.value);
    const errors = payload.errors || [];
    const alert = document.getElementById('blueprint-errors');
    if (errors.length) {
      alert.hidden = false;
      alert.textContent = `${errors.length} invalid custom blueprint${errors.length === 1 ? '' : 's'} ignored.`;
    }
  } catch (error) {
    catalog.innerHTML = '';
    document.getElementById('blueprint-note').textContent = error.message;
    button.disabled = true;
  }
}

function selectBlueprint(id) {
  const select = document.getElementById('new-blueprint');
  select.value = id;
  document.querySelectorAll('.blueprint-option').forEach(option => {
    const selected = option.dataset.blueprint === id;
    option.classList.toggle('selected', selected);
    option.querySelector('input').checked = selected;
  });
  updateBlueprintSelection();
}

function updateBlueprintSelection() {
  const item = BLUEPRINTS.find(candidate => candidate.id === document.getElementById('new-blueprint').value);
  if (!item) return;
  const php = document.getElementById('new-php');
  php.innerHTML = item.php.allowed.map(version => `<option value="${esc(version)}">PHP ${esc(version)}</option>`).join('');
  const risk = document.getElementById('php-risk-warning');
  if (risk) risk.hidden = php.value !== '7.4';
  php.onchange = () => { if (risk) risk.hidden = php.value !== '7.4'; };
  php.value = item.php.default;
  const note = document.getElementById('blueprint-note');
  note.textContent = item.description;
  const captured = document.getElementById('captured-panel');
  if (captured) captured.hidden = item.schema_version !== 2;
  if (item.schema_version === 2 && item.premium_plugins && item.premium_plugins.length) {
    const names = item.premium_plugins.map(plugin => plugin.name).slice(0, 5).join(', ');
    const extra = item.premium_plugins.length > 5 ? ', …' : '';
    note.textContent += ` — ⚠ includes ${item.premium_plugins.length} premium/custom plugin${item.premium_plugins.length === 1 ? '' : 's'} (${names}${extra}) that may require new license keys or re-activation.`;
  }
  populateWordpressField(item);
  updateExpectedTime();
}

// Captured blueprints can pin the origin's WordPress version. Offer that pinned
// version (default) or "Latest"; hide the control for blueprints that track latest.
function populateWordpressField(item) {
  const field = document.getElementById('new-wordpress-field');
  const select = document.getElementById('new-wordpress');
  if (!field || !select) return;
  const pinned = item && item.wordpress && item.wordpress !== 'latest' ? item.wordpress : null;
  if (!pinned) {
    field.hidden = true;
    select.innerHTML = '';
    return;
  }
  field.hidden = false;
  select.innerHTML =
    `<option value="${esc(pinned)}">WordPress ${esc(pinned)} (as captured)</option>` +
    `<option value="latest">Latest</option>`;
  select.value = pinned;
  refreshWordpressCompat();
}

// Soft, non-blocking advisory: a much older captured WordPress on a modern PHP may
// misbehave. We warn and let the spawn proceed (the origin's PHP is the safe default).
function refreshWordpressCompat() {
  const help = document.getElementById('new-wordpress-help');
  const select = document.getElementById('new-wordpress');
  if (!help || !select) return;
  const wp = select.value;
  const php = document.getElementById('new-php').value;
  const wpMajor = wp === 'latest' ? null : parseInt(wp.split('.')[0], 10);
  const phpNum = parseFloat(php);
  if (wpMajor !== null && wpMajor < 6 && phpNum >= 8.0) {
    help.textContent = `⚠ WordPress ${wp} predates PHP ${php}; it may misbehave. Consider PHP 7.4 or a newer WordPress.`;
    help.classList.add('field-warning');
  } else {
    help.textContent = "Captured blueprints reproduce the origin's WordPress version.";
    help.classList.remove('field-warning');
  }
}

// The launch bar's live estimate: the real number for the CURRENT choice, so the
// "first time is slow" warning only appears when it is actually true.
function updateExpectedTime() {
  const timeEl = document.getElementById('expected-time');
  const noteEl = document.getElementById('expected-time-note');
  if (!timeEl) return;
  const blueprintId = document.getElementById('new-blueprint').value;
  const version = document.getElementById('new-php').value;
  const base = blueprintTime(blueprintId);
  const lifetime = parseInt(document.getElementById('new-lifetime').value, 10) || 0;
  const expiry = lifetime ? ` · expires after ${lifetime} day${lifetime === 1 ? '' : 's'}` : '';
  if (PHP_IMAGES === null || !version) {
    timeEl.textContent = base;
    timeEl.className = '';
    noteEl.textContent = expiry.replace(' · ', '');
    return;
  }
  if (PHP_IMAGES.includes(version)) {
    timeEl.textContent = base;
    timeEl.className = 'time-fast';
    noteEl.textContent = `PHP ${version} image ready${expiry}`;
  } else {
    timeEl.textContent = '~5 min';
    timeEl.className = 'time-slow';
    noteEl.textContent = `one-off first build for PHP ${version}, then ${base}${expiry}`;
  }
}

function togglePhpPanel() {
  const head = document.getElementById('php-panel-toggle');
  const body = document.getElementById('php-panel-body');
  const open = head.getAttribute('aria-expanded') === 'true';
  head.setAttribute('aria-expanded', String(!open));
  body.hidden = open;
}

function phpFormChanged() {
  const chip = document.getElementById('php-modified');
  const s = collectPhpSettings(true);
  const changed = s === null ? 0
    : Object.keys(PHP_DEFAULTS).filter(k => s[k] !== PHP_DEFAULTS[k]).length;
  chip.hidden = changed === 0;
  chip.textContent = `${changed} custom value${changed === 1 ? '' : 's'}`;
}

function resetPhpForm() {
  document.getElementById('php-memory').value = PHP_DEFAULTS.memory_limit;
  document.getElementById('php-upload').value = PHP_DEFAULTS.upload_max_filesize;
  document.getElementById('php-post').value = PHP_DEFAULTS.post_max_size;
  document.getElementById('php-exec').value = PHP_DEFAULTS.max_execution_time;
  document.getElementById('php-vars').value = PHP_DEFAULTS.max_input_vars;
  document.getElementById('php-input-time').value = PHP_DEFAULTS.max_input_time;
  document.getElementById('php-display-errors').checked = PHP_DEFAULTS.display_errors;
  document.getElementById('php-modified').hidden = true;
}

function healthClass(h) {
  if (!h) return 'gray';
  h = h.toLowerCase();
  if (h.includes('healthy')) return 'green';
  if (h.includes('unhealthy')) return 'red';
  if (h.includes('starting')) return 'yellow';
  return 'gray';
}
function statusClass(s) {
  s = (s || '').toLowerCase();
  if (s.startsWith('up')) return 'green';
  if (s.startsWith('exit') || s.startsWith('dead')) return 'red';
  return 'yellow';
}
function pctClass(p) { return p >= 90 ? 'crit' : (p >= 70 ? 'warn' : ''); }
function esc(s) { return (s || '').replace(/[&<>"'`]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;','`':'&#96;'}[c])); }

function showToast(msg, isErr) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.toggle('err', !!isErr);
  t.style.display = 'block';
  clearTimeout(t._timer);
  t._timer = setTimeout(() => { t.style.display = 'none'; }, 2200);
}

async function logoutCockpit() {
  await fetch(`${BASE}/auth/logout`, { method: 'POST' });
  location.href = '/login';
}

// Administrators who activated with password + code have no passkey yet. Nudge
// them (once per session) to add one, using the same hardened create() flow.
async function checkPasskeyNudge() {
  const banner = document.getElementById('passkey-nudge');
  if (!banner || sessionStorage.getItem('passkey-nudge-dismissed')) return;
  try {
    const state = await fetch(`${BASE}/auth/state`, { cache: 'no-store' }).then(response => response.json());
    if (state.authenticated && state.has_passkey === false) banner.hidden = false;
  } catch (error) { /* non-blocking */ }
}
function dismissPasskeyNudge() {
  sessionStorage.setItem('passkey-nudge-dismissed', '1');
  const banner = document.getElementById('passkey-nudge');
  if (banner) banner.hidden = true;
}
async function addPasskey() {
  const button = document.getElementById('passkey-nudge-add');
  if (!window.isSecureContext) { showToast('Passkeys require a valid HTTPS connection'); return; }
  if (!window.PublicKeyCredential) { showToast('This browser cannot create passkeys'); return; }
  button.disabled = true;
  button.textContent = 'Waiting for passkey…';
  try {
    const startResponse = await fetch(`${BASE}/auth/passkey/register/start`, { method: 'POST' });
    const start = await startResponse.json();
    if (!startResponse.ok) throw new Error(start.detail || 'Unable to start passkey registration');
    const credential = await navigator.credentials.create({ publicKey: prepareCreationPublicKey(start.publicKey) });
    if (!credential) throw new Error('Passkey creation was cancelled');
    const finishResponse = await fetch(`${BASE}/auth/passkey/register/finish`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ceremony: start.ceremony, credential: serializeAttestation(credential), passkey_name: 'Passkey' }),
    });
    const finish = await finishResponse.json();
    if (!finishResponse.ok) throw new Error(finish.detail || 'Passkey registration failed');
    showToast('Passkey added — you can now sign in with it');
    dismissPasskeyNudge();
  } catch (error) {
    showToast(passkeyErrorMessage(error));
  } finally {
    button.disabled = false;
    button.textContent = 'Add a passkey';
  }
}

async function loadUpdateStatus() {
  const panel = document.getElementById('update-panel');
  try {
    const response = await fetch(`${BASE}/update-status`, { cache: 'no-store' });
    const status = await response.json();
    const dot = document.getElementById('update-dot');
    if (dot) dot.hidden = !status.update_available;
    if (!panel) return;
    document.getElementById('installed-version').textContent = status.current || 'Unknown';
    document.getElementById('latest-version').textContent = status.version || 'Unavailable';
    document.getElementById('update-state').textContent = status.error
      ? 'Check failed' : status.update_available ? 'Update available'
        : status.version_status === 'ahead' ? 'Development build' : 'Up to date';
    if (status.error) {
      const error = document.getElementById('update-error');
      error.textContent = status.error;
      error.hidden = false;
      return;
    }
    const details = document.getElementById('update-details');
    details.hidden = !status.update_available;
    document.getElementById('release-name').textContent = status.name || `SpawnWP ${status.version}`;
    document.getElementById('release-notes').textContent = status.notes || 'No release notes provided.';
  } catch (error) {
    if (panel) {
      document.getElementById('update-state').textContent = 'Check failed';
      const alert = document.getElementById('update-error');
      alert.textContent = error.message;
      alert.hidden = false;
    }
  }
}

function copyUpdateCommand() {
  navigator.clipboard.writeText('sudo spawnwp update');
  showToast('Update command copied');
}

async function applyDashboardUpdate() {
  if (UPDATE_RUNNING) return;
  const current = document.getElementById('installed-version').textContent;
  const latest = document.getElementById('latest-version').textContent;
  if (!confirm(`Install SpawnWP ${latest}?\n\nThe cockpit will restart during the update. Existing WordPress environments keep running.`)) return;
  const button = document.getElementById('apply-update');
  const progress = document.getElementById('update-progress');
  UPDATE_RUNNING = true;
  button.disabled = true;
  progress.textContent = 'Starting signed update…';
  document.getElementById('update-state').textContent = 'Updating';
  try {
    const response = await sensitiveFetch(`${BASE}/update/apply`, { method: 'POST' });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.detail || `HTTP ${response.status}`);
    monitorDashboardUpdate(current, 0);
  } catch (error) {
    UPDATE_RUNNING = false;
    button.disabled = false;
    progress.textContent = error.message;
    showToast(error.message, true);
  }
}

async function monitorDashboardUpdate(previousVersion, attempt) {
  const progress = document.getElementById('update-progress');
  try {
    // While the cockpit restarts itself mid-update, these fetches fail or
    // return nginx's HTML error page: every network/parse error here is
    // transient by definition. The only fatal signal is the updater job
    // explicitly reporting failure.
    const version = await fetch(`${BASE}/version`, { cache: 'no-store' }).then(response => response.json());
    if (version.version && version.version !== previousVersion) {
      progress.textContent = `Updated to ${version.version}. Reloading…`;
      document.getElementById('update-state').textContent = 'Up to date';
      setTimeout(() => location.reload(), 1500);
      return;
    }
    const job = await fetch(`${BASE}/update/job`, { cache: 'no-store' }).then(response => response.json());
    if (job.state === 'failed' || job.exit_code) {
      const failure = new Error(job.error || 'Update failed');
      failure.updateFailed = true;
      throw failure;
    }
    progress.textContent = job.state === 'active' ? 'Installing and verifying the release…' : 'Waiting for the updater…';
  } catch (error) {
    if (error.updateFailed) {
      UPDATE_RUNNING = false;
      document.getElementById('apply-update').disabled = false;
      progress.textContent = error.message;
      showToast(error.message, true);
      return;
    }
    progress.textContent = 'Cockpit is restarting; reconnecting…';
  }
  if (attempt >= 120) {
    UPDATE_RUNNING = false;
    document.getElementById('apply-update').disabled = false;
    progress.textContent = 'Update timed out. Check: sudo systemctl status spawnwp-update';
    return;
  }
  setTimeout(() => monitorDashboardUpdate(previousVersion, attempt + 1), 2000);
}

async function loadTelemetryStatus() {
  const state = document.getElementById('telemetry-state');
  const toggle = document.getElementById('telemetry-toggle');
  if (!state) return;
  try {
    const status = await fetch(`${BASE}/telemetry`, { cache: 'no-store' }).then(response => response.json());
    state.textContent = status.enabled && status.expires_at
      ? `Enabled until ${new Date(status.expires_at * 1000).toLocaleDateString()}` : 'Disabled';
    toggle.checked = !!status.enabled;
    toggle.disabled = false;
  } catch (error) {
    state.textContent = 'Unavailable';
    toggle.disabled = true;
  }
}

async function changeTelemetry(toggle) {
  toggle.disabled = true;
  const enabling = toggle.checked;
  if (enabling) {
    const accepted = confirm('Help us improve SpawnWP\n\nShare anonymous aggregate data once a week for 90 days: SpawnWP version, OS, architecture, enabled feature flags and current environment count.\n\nWe do not collect domains, IP addresses, site names, content, credentials or logs. You can disable this at any time.\n\nEnable telemetry?');
    if (!accepted) { toggle.checked = false; toggle.disabled = false; return; }
  } else if (!confirm('Disable telemetry and delete the local installation identifier?')) {
    toggle.checked = true;
    toggle.disabled = false;
    return;
  }
  try {
    const response = await fetch(`${BASE}/telemetry/${enabling ? 'enable' : 'disable'}`, { method: 'POST' });
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).detail || 'Request failed');
    showToast(enabling ? 'Telemetry enabled for 90 days' : 'Telemetry disabled');
  } catch (error) {
    showToast(`Unable to ${enabling ? 'enable' : 'disable'} telemetry: ${error.message}`, true);
  } finally {
    await loadTelemetryStatus();
  }
}

// ── Project list (rebuilds the .card-top, never the output box) ──────────────
async function loadProjects() {
  const el = document.getElementById('projects-list');
  if (!el) return;
  const hasCards = el.querySelector('.card') !== null;
  let projects;
  try {
    const res = await fetch(`${BASE}/projects`, { cache: 'no-store' });
    if (!res.ok) {
      // Keep the last-good cards on a transient error; only take over the list
      // when we have nothing to show yet.
      showProjectsNotice(`Error ${res.status} while refreshing.${res.status === 401 ? ' Sign in again.' : ''}`, hasCards);
      return;
    }
    projects = await res.json();
  } catch (e) {
    showProjectsNotice(`Network error while refreshing: ${e.message}.`, hasCards);
    return;
  }
  // A successful but empty poll while cards exist is almost always a transient
  // blip (the host always has at least the dev site): keep the cards rather than
  // blanking the dashboard. A site actually removed leaves the others in the
  // list (non-empty), and a destroy removes its own card when its stream ends.
  if (!projects.length && hasCards) {
    showProjectsNotice('Refreshing…', true, false);
    return;
  }
  clearProjectsNotice();

  const seen = new Set();
  for (const p of projects) {
    seen.add(p.name);
    let card = document.getElementById(`card-${p.name}`);
    if (!card) {
      card = document.createElement('div');
      card.className = 'card';
      card.id = `card-${p.name}`;
      card.innerHTML = `<div class="card-top" id="top-${p.name}"></div>
        <div class="wpcli-panel" id="wpcli-${p.name}">
          <span class="wpcli-prompt">wp</span>
          <input type="text" id="wpcli-${p.name}-input" spellcheck="false" autocomplete="off"
                 placeholder="plugin list — Enter to run, ↑/↓ history"
                 onkeydown="wpCliKey(event, '${p.name}')">
          <button class="btn-neutral btn-sm" id="wpcli-${p.name}-run" onclick="runWpCli('${p.name}')">Run</button>
        </div>
        <div class="output-box" id="out-${p.name}">
          <div class="output-head"><span class="out-label">output</span><span><button class="icon-btn" onclick="copyBox('out-${p.name}')">⧉</button><button class="icon-btn" onclick="closeBox('out-${p.name}')">✕</button></span></div>
          <div class="disk-visual" id="out-${p.name}-visual"></div>
          <div class="output-body" id="out-${p.name}-body"></div>
        </div>`;
      el.appendChild(card);
      applyCollapsed(p.name);
    }
    const signature = JSON.stringify(p);
    // Never re-render a card whose group is being edited: it would destroy the
    // open input mid-typing. The next poll after the edit closes picks it up.
    if (projectSignatures[p.name] !== signature && !EDITING_GROUP.has(p.name)) {
      document.getElementById(`top-${p.name}`).innerHTML = renderTop(p);
      card.dataset.filter = [p.name, p.url, p.blueprint && p.blueprint.name, p.group]
        .filter(Boolean).join(' ').toLowerCase();
      card.dataset.group = (p.group || '').trim();
      card.dataset.groupColor = String(p.group_color || 0);
      // The card border carries the group colour (grey when ungrouped/uncoloured).
      card.className = 'card' + (p.group_color ? ` group-c${p.group_color}` : '')
        + (card.classList.contains('collapsed') ? ' collapsed' : '')
        + (card.classList.contains('filtered-out') ? ' filtered-out' : '');
      projectSignatures[p.name] = signature;
    }
    if (!(p.name in dbCache)) loadDbInfo(p.name);
    else applyDbInfo(p.name);
  }
  // Remove cards for projects that disappeared — but never yank a card whose
  // destroy is still streaming its log; it is removed when that stream ends.
  el.querySelectorAll('.card').forEach(c => {
    const n = c.id.replace('card-', '');
    if (!seen.has(n) && !DESTROYING.has(n)) {
      c.remove();
      delete projectSignatures[n];
      delete dbCache[n];
    }
  });
  // Drop the initial "Loading…" placeholder once we have a real answer.
  el.querySelectorAll('.loading-copy').forEach(p => p.remove());
  refreshGroupNames(projects);
  layoutProjects(projects);
  updateProjectsEmptyState();
  applyProjectFilter();
}

// Non-destructive status line above the list: preserves existing cards during a
// transient empty/error poll, so the dashboard never blanks out on its own.
function showProjectsNotice(msg, keepCards, isErr = true) {
  const el = document.getElementById('projects-list');
  if (!el) return;
  const cls = 'projects-notice' + (isErr ? ' projects-notice-err' : '');
  if (keepCards) {
    let notice = document.getElementById('projects-notice');
    if (!notice) {
      notice = document.createElement('p');
      notice.id = 'projects-notice';
      el.prepend(notice);
    }
    notice.className = cls;
    notice.textContent = msg;
  } else {
    el.innerHTML = `<p class="${cls}">${esc(msg)}</p>`;
  }
}
function clearProjectsNotice() {
  const notice = document.getElementById('projects-notice');
  if (notice) notice.remove();
}
// Show the friendly "no sites" line only when there really are zero cards.
function updateProjectsEmptyState() {
  const el = document.getElementById('projects-list');
  if (!el) return;
  const hasCards = el.querySelector('.card') !== null;
  let empty = document.getElementById('projects-empty');
  if (!hasCards) {
    if (!empty) {
      empty = document.createElement('p');
      empty.id = 'projects-empty';
      empty.className = 'projects-notice';
      empty.textContent = 'No sites yet.';
      el.appendChild(empty);
    }
  } else if (empty) {
    empty.remove();
  }
}

function updateClock() {
  const clock = document.getElementById('header-clock');
  if (!clock) return;
  const now = new Date();
  clock.dateTime = now.toISOString();
  clock.textContent = now.toLocaleTimeString('en-GB', {
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  });
}

const adminerUpdating = new Set();
const adminerFailed = new Set();

function adminerButton(p) {
  const busy = adminerUpdating.has(p.name);
  const label = busy ? 'Updating…' : p.adminer_update_pending ? 'Selected for next start'
    : p.adminer_update_available ? (adminerFailed.has(p.name) ? 'Retry update' : 'Update Adminer')
    : p.adminer_security_status === 'patched' && p.adminer_php_security_status === 'patched'
      ? '✓ Up to date' : 'Review in System';
  const disabled = busy || !p.adminer_update_available;
  return `<button class="btn-neutral btn-sm sensitive" ${disabled ? 'disabled' : ''}
    title="Adminer ${esc(p.adminer_target_version)} · ${esc(p.name)}"
    onclick="updateAdminer('${p.name}')">${label}</button>`;
}

function renderTop(p) {
  const overallOk = p.containers.length > 0 && p.containers.every(c => healthClass(c.health) === 'green' || (!c.health && statusClass(c.status) === 'green'));
  const overallClass = overallOk ? 'green' : (p.containers.length === 0 ? 'gray' : 'red');
  const overallLabel = overallClass === 'green' ? 'Running' : overallClass === 'gray' ? 'Down' : 'Error';

  const rows = p.containers.map(c => {
    const cls = c.health ? healthClass(c.health) : statusClass(c.status);
    const stxt = c.health || (c.status || '').split(' ')[0] || '—';
    const id = c.container;   // full container name, key for stats
    return `<tr>
      <td class="svc-name">${esc(c.name)}</td>
      <td><span class="badge badge-${cls}" title="${esc(c.status)}"><span class="dot"></span>${esc(stxt)}</span></td>
      <td class="svc-cpu" id="cpu-${id}">·</td>
      <td class="svc-mem-cell">
        <div class="svc-mem-text" id="mem-${id}">·</div>
        <div class="metric-bar"><div class="metric-fill" id="bar-${id}"></div></div>
      </td>
      <td class="svc-actions">
        ${c.name === 'adminer' ? adminerButton(p) : ''}
        <button class="icon-btn sensitive" title="Restart ${esc(c.name)}" onclick="runAction('${p.name}','restart','${esc(c.name)}')">↺</button>
        <button class="icon-btn" title="Logs ${esc(c.name)}" onclick="runAction('${p.name}','logs','${esc(c.name)}')">▤</button>
      </td>
    </tr>`;
  }).join('');

  const table = p.containers.length ? `<table class="svc-table">
      <thead><tr><th>Service</th><th>Status</th><th>CPU</th><th>Memory</th><th></th></tr></thead>
      <tbody>${rows}</tbody></table>` : '<p class="card-meta" style="margin-top:12px">No running containers · 0 MiB counted toward container capacity</p>';

  const urlHtml = p.url
    ? `<a href="${esc(p.url)}/" target="_blank" rel="noopener" style="color:var(--accent);text-decoration:none" title="Open the site">${esc(p.url)} ↗</a>
       &nbsp;·&nbsp;
       <a href="${esc(p.url)}/wp-admin/" target="_blank" rel="noopener" style="color:var(--accent);text-decoration:none" title="Open WordPress admin">WP Admin ↗</a>`
    : '—';

  const anyUp = p.containers.some(c => (c.status || '').toLowerCase().startsWith('up'));
  const destroyBtn = p.name === 'wp-dev' ? '' : (anyUp
    ? `<button class="btn-danger btn-sm sensitive" disabled title="Bring the site Down first to destroy it">🗑 Destroy</button>`
    : `<button class="btn-danger btn-sm sensitive" title="Permanently delete the site" onclick="destroyProject('${p.name}')">🗑 Destroy</button>`);

  return `<div class="card-header">
      <div>
        <div class="card-title" role="button" tabindex="0" aria-expanded="true" title="Collapse / expand this site" onclick="toggleCollapse('${p.name}')" onkeydown="collapseKey(event, '${p.name}')"><span class="collapse-toggle" aria-hidden="true">▾</span>${esc(p.name)}</div>
        <div class="card-meta">${urlHtml} &nbsp;·&nbsp; PHP ${esc(p.php_full_version || p.php)} &nbsp;·&nbsp; Blueprint ${esc(p.blueprint.name)} ${esc(p.blueprint.version)} &nbsp;·&nbsp; Host port ${esc(p.port)} (local)</div>
        <div class="card-meta" id="db-${p.name}">DB …</div>
        ${p.runtime_migration_required ? '<div class="blueprint-warning">This site has customized runtime configuration. Review its migration before updating PHP.</div>' : ''}
        ${p.php_legacy || p.php_security_status !== 'patched' || p.adminer_php_security_status !== 'patched' ? `<div class="blueprint-warning"><strong>PHP security warning</strong><br>${p.php_legacy ? 'PHP 7.4 is end-of-life; verified backports do not provide general upstream support. ' : ''}${p.php_security_status === 'vulnerable' ? `This site's PHP ${esc(p.php_full_version)} is vulnerable. ` : p.php_security_status !== 'patched' ? 'The site PHP patch status could not be verified. ' : ''}${p.adminer_php_security_status === 'vulnerable' ? `Adminer PHP ${esc(p.adminer_php_full_version)} is vulnerable. ` : p.adminer_php_security_status === 'unverified' ? 'Adminer PHP patch status could not be verified. ' : ''}Update the runtime before exposing this site to the Internet. For LAB use, keep it isolated and accept the risk.</div>` : ''}
      </div>
      <span class="card-badges">${groupChip(p)}${expiryBadge(p)}<span class="badge badge-${overallClass}"><span class="dot"></span>${overallLabel}</span></span>
    </div>
    ${table}
    ${p.adminer_security_status === 'vulnerable' && !p.adminer_update_pending ? `<div class="blueprint-warning">Adminer security update required. Minimum version ${esc(p.adminer_minimum_fixed)}.</div>` : ''}
    <p class="card-meta">Adminer ${esc(p.adminer_version || 'unknown')} · PHP ${esc(p.adminer_php_full_version || 'unknown')}</p>
    <div class="actions">
      <button class="btn-success btn-sm sensitive" onclick="runAction('${p.name}','up')">▶ Up</button>
      <button class="btn-danger btn-sm sensitive" onclick="runAction('${p.name}','down')">■ Down</button>
      <button class="btn-neutral btn-sm sensitive" onclick="runAction('${p.name}','restart')">↺ Restart</button>
      ${p.containers.some(c => c.name === 'adminer') ? '' : adminerButton(p)}
      <button class="btn-neutral btn-sm sensitive" onclick="updateNginx('${p.name}')">Update Nginx</button>
      <button class="btn-neutral btn-sm sensitive" onclick="runAction('${p.name}','snapshot')">💾 Snapshot</button>
      <button class="btn-neutral btn-sm" onclick="showSnapshots('${p.name}')">🕘 Restore</button>
      <button class="btn-neutral btn-sm" onclick="runAction('${p.name}','disk')">📊 Disk</button>
      <button class="btn-db btn-sm" onclick="openAdminer('${p.name}')">🗄 DB ▸</button>
      ${p.mail_url ? `<button class="btn-db btn-sm" onclick="window.open('${esc(p.mail_url)}','_blank','noopener')" title="Open Mailpit (captured mail)">✉️ Mailpit ▸</button>` : ''}
      <button class="btn-neutral btn-sm" onclick="showWpAdmin('${p.name}')">🔑 WP credentials</button>
      <button class="btn-neutral btn-sm" onclick="showPhpIni('${p.name}')" title="memory_limit, upload sizes, execution time…">⚙️ PHP settings</button>
      <button class="btn-neutral btn-sm" onclick="showFiles('${p.name}')" title="Browse, edit and upload this site's files">📂 Files</button>
      <button class="btn-neutral btn-sm" onclick="toggleWpCli('${p.name}')" title="Run WP-CLI commands inside this site">⌨ WP-CLI</button>
      ${p.expires_at ? `<button class="btn-neutral btn-sm" onclick="showExpiry('${p.name}', ${p.days_left})" title="Extend the lifetime or make the site permanent">⏳ Lifetime</button>` : ''}
      <select class="sensitive" ${PHP_SWITCH_ACTIVE.has(p.name) ? 'disabled title="PHP switch in progress"' : ''} onchange="if(this.value) phpSwitch('${p.name}', this.value, '${esc(p.php_image_tag || p.php)}'); this.value=''">
        <option value="">PHP ${esc(p.php)} ▾</option>
        <option value="7.4">→ PHP 7.4 (legacy)</option>
        <option value="8.2">→ PHP 8.2</option>
        <option value="8.3">→ PHP 8.3</option>
        <option value="8.4">→ PHP 8.4</option>
        <option value="8.5">→ PHP 8.5</option>
      </select>
      ${destroyBtn}
    </div>`;
}

// ── DB info ──────────────────────────────────────────────────────────────────
async function loadDbInfo(name) {
  try {
    const res = await fetch(`${BASE}/db/${name}`, { cache: 'no-store' });
    if (res.ok) { dbCache[name] = await res.json(); applyDbInfo(name); }
  } catch (e) { /* silent */ }
}
function applyDbInfo(name) {
  const el = document.getElementById(`db-${name}`);
  if (!el) return;
  const d = dbCache[name];
  if (d && d.size_mb != null) el.textContent = `DB ${d.size_mb} MB · ${d.tables} tables`;
  else el.textContent = 'DB n/a';
}

// ── Live metrics (every 4s): host panel + per-container cpu/mem ───────────────
async function pollMetrics() {
  try {
    const requests = [fetch(`${BASE}/host`, { cache: 'no-store' })];
    if (document.body.dataset.page === 'manage') requests.push(fetch(`${BASE}/stats`, { cache: 'no-store' }));
    const [hRes, sRes] = await Promise.all(requests);
    if (hRes.ok) applyHost(await hRes.json());
    if (sRes && sRes.ok) applyStats(await sRes.json());
  } catch (e) { /* expired session or network: silent, retry on the next tick */ }
}
function applyHost(h) {
  const ram = h.ram, disk = h.disk;
  setRing('kpi-ram', ram.pct);
  setRing('kpi-disk', disk.pct);
  document.getElementById('host-ram-pct').textContent = `${Math.round(ram.pct)}%`;
  document.getElementById('host-ram-text').textContent = `${(ram.used_mb/1024).toFixed(1)} / ${(ram.total_mb/1024).toFixed(1)} GB`;
  document.getElementById('host-disk-pct').textContent = `${Math.round(disk.pct)}%`;
  document.getElementById('host-disk-text').textContent = `${disk.used_gb} / ${disk.total_gb} GB`;
  const load = h.load || [0,0,0];
  const cores = (h.status && h.status.ncpu) || 1;
  const loadPct = Math.max(0, load[0] / cores * 100);
  setRing('kpi-load', loadPct);
  document.getElementById('host-load-pct').textContent = `${Math.round(loadPct)}%`;
  document.getElementById('host-load').textContent = `${load.join(' · ')} / ${cores} cores`;
  const uh = h.uptime_h || 0;
  document.getElementById('host-uptime').textContent = uh >= 24 ? `${(uh/24).toFixed(1)} d` : `${uh} h`;

  const capacity = h.capacity || {};
  const capacityBox = document.getElementById('capacity-summary');
  const capacityValue = document.getElementById('capacity-value');
  const capacityDetail = document.getElementById('capacity-detail');
  if (capacityBox && capacityValue && capacityDetail) {
    if (capacity.error) {
      capacityBox.className = 'capacity-summary crit';
      capacityValue.textContent = 'Unavailable';
      capacityDetail.textContent = capacity.error;
    } else {
      const committed = capacity.committed_mb || 0;
      const allocatable = capacity.allocatable_mb || 0;
      const available = capacity.available_mb || 0;
      const ratio = allocatable ? committed / allocatable : 1;
      const advisory = capacity.admission_policy === 'advisory';
      const severity = capacity.overcommitted || ratio >= .9 ? ' crit' : (advisory || ratio >= .7 ? ' warn' : '');
      capacityBox.className = `capacity-summary${severity}${advisory ? ' advisory' : ''}`;
      capacityValue.textContent = `${(committed / 1024).toFixed(1)} / ${(allocatable / 1024).toFixed(1)} GiB reserved`;
      if (capacity.overcommitted && advisory) {
        capacityDetail.textContent = `Advisory policy · overcommitted · new starts allowed; swap/OOM risk · system reserve ${(capacity.system_reserve_mb / 1024).toFixed(1)} GiB`;
      } else if (capacity.overcommitted) {
        capacityDetail.textContent = `Overcommitted · new starts and memory increases are blocked · system reserve ${(capacity.system_reserve_mb / 1024).toFixed(1)} GiB`;
      } else if (advisory) {
        capacityDetail.textContent = `Advisory RAM policy · ${(available / 1024).toFixed(1)} GiB available · swap/OOM risk if overcommitted`;
      } else {
        capacityDetail.textContent = `${(available / 1024).toFixed(1)} GiB available · ${capacity.running_containers || 0} running containers · Down sites count zero`;
      }
    }
  }

  // Guardrail: banner + disabling sensitive actions
  const st = h.status || {};
  SYS_BUSY = !!st.busy;
  document.body.classList.toggle('sys-busy', SYS_BUSY);
  if (SYS_BUSY) {
    const r = st.reason ? st.reason.charAt(0).toUpperCase() + st.reason.slice(1) : 'System under load';
    document.getElementById('sys-banner-text').textContent =
      r + ' — sensitive actions disabled to avoid instability.';
  }
}

function setRing(id, pct) {
  const el = document.getElementById(id);
  if (!el) return;
  el.style.setProperty('--ring-value', `${Math.min(Math.max(pct, 0), 100)}%`);
  el.classList.toggle('warn', pct >= 70 && pct < 90);
  el.classList.toggle('crit', pct >= 90);
}
function applyStats(stats) {
  for (const [name, s] of Object.entries(stats)) {
    const cpu = document.getElementById(`cpu-${name}`);
    const mem = document.getElementById(`mem-${name}`);
    const bar = document.getElementById(`bar-${name}`);
    if (cpu) cpu.textContent = s.cpu;
    if (mem) mem.textContent = `${s.mem_used} / ${s.mem_limit}`;
    if (bar) setBar(`bar-${name}`, parseFloat(s.mem_pct) || 0);
  }
}
function setBar(id, pct) {
  const bar = document.getElementById(id);
  if (!bar) return;
  bar.style.width = Math.min(pct, 100) + '%';
  bar.className = 'metric-fill ' + pctClass(pct);
}

// ── Output boxes ─────────────────────────────────────────────────────────────
function getOutputBox(id) {
  const box = document.getElementById(id);
  box.classList.add('visible');
  const vis = document.getElementById(id + '-visual');
  if (vis) { vis.style.display = 'none'; vis.innerHTML = ''; }
  const body = document.getElementById(id + '-body');
  body.classList.remove('fm-mode');   // reset: other consumers use the capped box
  body.textContent = '';
  body.style.display = '';
  return body;
}
function closeBox(id) { document.getElementById(id).classList.remove('visible'); }
function copyBox(id) {
  const body = document.getElementById(id + '-body');
  navigator.clipboard.writeText(body.textContent).then(() => showToast('Copied to clipboard'));
}
function appendLine(body, line, isErr) {
  const span = document.createElement('span');
  if (isErr) span.className = 'output-line-err';
  span.textContent = line + '\n';
  body.appendChild(span);
  body.scrollTop = body.scrollHeight;
}

function streamSSE(url, payload, boxId, onDone, options = {}) {
  const body = getOutputBox(boxId);
  let completed = false;
  const finish = ok => {
    if (completed) return;
    completed = true;
    if (onDone) onDone(ok);
  };
  sensitiveFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }).then(async res => {
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: res.statusText }));
      if (options.onError) options.onError(new Error(err.detail || res.statusText), body);
      else appendLine(body, '❌ ' + (err.detail || res.statusText), true);
      finish(false);
      return;
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const parts = buf.split('\n\n');
      buf = parts.pop();
      for (const part of parts) {
        const match = part.match(/^data: (.+)$/m);
        if (!match) continue;
        const line = JSON.parse(match[1]);
        if (line && typeof line === 'object') {
          if (options.onEvent) options.onEvent(line, body);
          continue;
        }
        if (line.startsWith('__EXIT__')) {
          const rc = parseInt(line.replace('__EXIT__', ''));
          if (options.onExit) options.onExit(rc, body);
          else appendLine(body, rc === 0 ? '✅ Done.' : `❌ Exited with code ${rc}`, rc !== 0);
          finish(rc === 0);
          return;
        }
        appendLine(body, line, line.toLowerCase().includes('error'));
        if (options.onLine) options.onLine(line, body);
      }
    }
    appendLine(body, '⚠️ Connection closed before the final status. Refreshing state.', true);
    finish(false);
  }).catch(e => {
    if (options.onError) options.onError(e, body);
    else appendLine(body, '❌ ' + e.message, true);
    finish(false);
  });
}

function initPhpProgress(project, target) {
  const box = document.getElementById(`out-${project}`);
  const visual = document.getElementById(`out-${project}-visual`);
  const body = document.getElementById(`out-${project}-body`);
  box.querySelector('.out-label').textContent = `PHP switch → ${target}`;
  visual.style.display = 'block';
  visual.className = 'disk-visual php-progress';
  visual.innerHTML = `<div class="php-progress-head"><div><strong>Preparing PHP ${esc(target)}</strong><span id="php-phase-${project}">Checking image cache…</span></div><b id="php-percent-${project}">0%</b></div><div class="php-progress-track"><div id="php-bar-${project}"></div></div><div class="php-first-notice" id="php-notice-${project}" hidden></div><button class="php-details" type="button">Show technical details</button>`;
  body.style.display = 'none';
  visual.querySelector('.php-details').onclick = event => {
    const opening = body.style.display === 'none';
    body.style.display = opening ? 'block' : 'none';
    event.target.textContent = opening ? 'Hide technical details' : 'Show technical details';
  };
}

function phpProgressEvent(project, event, body) {
  const phase = document.getElementById(`php-phase-${project}`);
  const percent = document.getElementById(`php-percent-${project}`);
  const bar = document.getElementById(`php-bar-${project}`);
  const notice = document.getElementById(`php-notice-${project}`);
  if (event.type === 'log') {
    appendLine(body, event.line || '');
    while (body.childElementCount > 500) body.firstElementChild.remove();
    return;
  }
  if (event.type === 'start') {
    if (event.first_download) {
      notice.hidden = false;
      notice.textContent = `First use of PHP ${event.target}: downloading and compiling the image may take several minutes.`;
    } else {
      notice.hidden = false;
      notice.classList.add('cached');
      notice.textContent = `PHP ${event.target} is already cached. This switch should be quick.`;
    }
    phase.textContent = `PHP ${event.previous} → PHP ${event.target}`;
    return;
  }
  if (event.type === 'progress') {
    phase.textContent = event.message || event.phase || 'Working…';
    bar.classList.toggle('indeterminate', !!event.indeterminate);
    if (event.percent != null) {
      bar.style.width = `${Math.max(0, Math.min(100, event.percent))}%`;
      percent.textContent = `${event.percent}%`;
    } else {
      percent.textContent = 'Working';
    }
    return;
  }
  if (event.type === 'complete') {
    phase.textContent = event.message || 'PHP switch complete';
    percent.textContent = '100%';
    bar.classList.remove('indeterminate', 'failed');
    bar.classList.add('complete');
    bar.style.width = '100%';
    return;
  }
  if (event.type === 'error') {
    phase.textContent = event.message || 'PHP switch failed';
    percent.textContent = 'Failed';
    bar.classList.remove('indeterminate');
    bar.classList.add('failed');
    appendLine(body, `ERROR: ${event.message || 'PHP switch failed'}`, true);
  }
}

function monitorProjectRefresh() {
  loadProjects();
  const timer = setInterval(loadProjects, 1500);
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    loadProjects();
    setTimeout(loadProjects, 750);
  };
}

function runAction(project, action, service) {
  if (!['logs', 'disk'].includes(action) && blockedIfBusy()) return;
  const payload = { project, action };
  if (service) payload.service = service;
  const lifecycle = ['up', 'down', 'restart'].includes(action);
  const stopRefresh = lifecycle ? monitorProjectRefresh() : null;
  streamSSE(`${BASE}/run`, payload, `out-${project}`, ok => {
    if (stopRefresh) stopRefresh();
  });
  if (action === 'disk') loadDiskVisual(project);
}

// ── WP-CLI console ────────────────────────────────────────────────────────────
const WP_CLI_HISTORY = {};        // project → [commands run this session]
const WP_CLI_RUNNING = new Set(); // projects with a command in flight

function toggleWpCli(project) {
  const panel = document.getElementById(`wpcli-${project}`);
  if (!panel) return;
  panel.classList.toggle('visible');
  if (panel.classList.contains('visible')) document.getElementById(`wpcli-${project}-input`).focus();
}

function wpCliKey(event, project) {
  if (event.key === 'Enter') { runWpCli(project); return; }
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
  const hist = WP_CLI_HISTORY[project] || [];
  if (!hist.length) return;
  event.preventDefault();
  const input = event.target;
  let idx = input.dataset.histIdx === undefined || input.dataset.histIdx === ''
    ? hist.length : parseInt(input.dataset.histIdx);
  idx += event.key === 'ArrowUp' ? -1 : 1;
  idx = Math.min(Math.max(idx, 0), hist.length);
  input.dataset.histIdx = idx;
  input.value = idx === hist.length ? '' : hist[idx];
}

function runWpCli(project) {
  if (WP_CLI_RUNNING.has(project)) return;
  const input = document.getElementById(`wpcli-${project}-input`);
  const command = input.value.trim();
  if (!command) return;
  const hist = WP_CLI_HISTORY[project] = WP_CLI_HISTORY[project] || [];
  if (hist[hist.length - 1] !== command) hist.push(command);
  input.dataset.histIdx = '';
  const runBtn = document.getElementById(`wpcli-${project}-run`);
  WP_CLI_RUNNING.add(project);
  input.disabled = true;
  runBtn.disabled = true;
  const boxId = `out-${project}`;
  streamSSE(`${BASE}/wp-cli/${project}`, { command }, boxId, () => {
    WP_CLI_RUNNING.delete(project);
    input.disabled = false;
    runBtn.disabled = false;
    input.value = '';
    input.focus();
  }, {
    onExit: (rc, body) => {
      // A refused confirmation exits 0: WP-CLI prints the [y/n] prompt, reads
      // EOF (no TTY) and aborts without doing anything.
      if (/\[y\/n\]/i.test(body.textContent)) {
        appendLine(body, 'ℹ️ This command asks for confirmation and did not run: add --yes to confirm.', true);
      } else if (rc === 0) appendLine(body, '✅ Done (exit 0).');
      else appendLine(body, `❌ Exited with code ${rc}`, true);
    },
  });
  // streamSSE has already cleared the box synchronously: echo the prompt line first.
  const echoed = command.replace(/^wp\s+/, '');
  document.querySelector(`#${boxId} .out-label`).textContent = `wp ${echoed}`;
  appendLine(document.getElementById(`${boxId}-body`), `$ wp ${echoed}`);
}

// ── Disk visual: real site footprint + host context ──────────────────────────
const DV_COLORS = ['#f6b269', '#f8f8f8', '#a1a1aa', '#5c5c63', '#2b2b30'];
function fmtMB(x) { return x >= 1000 ? (x / 1000).toFixed(2) + ' GB' : x + ' MB'; }

async function loadDiskVisual(project) {
  const vis = document.getElementById(`out-${project}-visual`);
  if (!vis) return;
  vis.style.display = 'block';
  vis.innerHTML = '<span style="color:var(--muted);font-size:12px">Analyzing space…</span>';
  try {
    const res = await fetch(`${BASE}/disk/${project}`, { cache: 'no-store' });
    if (!res.ok) { vis.style.display = 'none'; return; }
    renderDiskVisual(vis, await res.json());
  } catch (e) { vis.style.display = 'none'; }
}
function renderDiskVisual(vis, d) {
  const label = n => n === 'db_data' ? 'DB volume' : n === 'wp_data' ? 'WordPress volume' : 'Volume ' + n;
  const contSum = Math.round((d.containers || []).reduce((a, c) => a + c.mb, 0) * 100) / 100;
  // Site footprint components
  const comps = (d.volumes || []).map(v => ({ label: label(v.name), mb: v.mb }));
  comps.push({ label: 'wp-content files (host)', mb: d.content_mb });
  comps.push({ label: 'Containers (writable layer)', mb: contSum });
  const total = d.total_mb || comps.reduce((a, c) => a + c.mb, 0) || 1;

  const segs = comps.map((c, i) =>
    `<div class="disk-seg" style="width:${(c.mb / total * 100)}%;background:${DV_COLORS[i % DV_COLORS.length]}" title="${esc(c.label)}: ${fmtMB(c.mb)}"></div>`
  ).join('');
  const legend = comps.map((c, i) =>
    `<span><span class="swatch" style="background:${DV_COLORS[i % DV_COLORS.length]}"></span>${esc(c.label)} <b>${fmtMB(c.mb)}</b></span>`
  ).join('');

  // Per-container detail
  const contDetail = (d.containers || [])
    .map(c => `${esc(c.name)} ${c.mb} MB`).join('  ·  ');

  // Host context
  const h = d.host, cls = pctClass(h.pct);
  const hc = cls === 'crit' ? 'var(--red)' : cls === 'warn' ? 'var(--yellow)' : 'var(--green)';

  vis.innerHTML = `
    <div class="dv-title">Site footprint “${esc(d.project)}” — <b style="color:var(--text)">${fmtMB(total)}</b></div>
    <div class="disk-stack">${segs}</div>
    <div class="disk-legend">${legend}</div>
    <div class="disk-docker">
      <div class="row"><span>Per-container layer</span><span style="color:var(--muted)">${contDetail || '—'}</span></div>
    </div>
    <div class="dv-title" style="margin-top:12px">Host disk /</div>
    <div class="disk-stack">
      <div class="disk-seg" style="width:${h.pct}%;background:${hc}"></div>
      <div class="disk-seg" style="width:${100 - h.pct}%;background:#334155"></div>
    </div>
    <div class="disk-legend">
      <span><span class="swatch" style="background:${hc}"></span>Used <b>${h.used_gb} GB</b> (${h.pct}%)</span>
      <span><span class="swatch" style="background:#334155"></span>Free <b>${h.free_gb} GB</b></span>
      <span>Total <b>${h.total_gb} GB</b></span>
    </div>`;
}

async function phpSwitch(project, version, currentImageTag) {
  if (blockedIfBusy()) return;
  if (PHP_SWITCH_ACTIVE.has(project)) {
    showToast('A PHP switch is already running for this environment', true);
    return;
  }
  let acceptedImageId = '';
  let acceptVulnerableRuntime = false;
  if (version === '7.4') {
    const suffix = String(currentImageTag || '').replace(/-trixie-[a-f0-9]+$/, '').replace(/^\d+\.\d+/, '');
    const targetTag = `${version}${suffix}`;
    try {
      const data = await fetch(`${BASE}/images`, { cache: 'no-store' }).then(r => r.json());
      acceptedImageId = (data.images || []).find(img => img.image_tag === targetTag)?.image_id || '';
    } catch (_) { /* The server will still require explicit acceptance. */ }
    const warning = 'WARNING: PHP 7.4 is an unsupported, end-of-life runtime. A verified backport fixes only the documented vulnerabilities. Use it only in an isolated LAB environment that is not exposed to the Internet. You are responsible for the risk.\n\nI understand the risks and accept responsibility for using this runtime.\n\nContinue with this runtime?';
    if (!confirm(warning)) return;
    acceptVulnerableRuntime = true;
  }
  PHP_SWITCH_ACTIVE.add(project);
  delete projectSignatures[project];
  loadProjects();
  streamSSE(`${BASE}/php-switch`, { project, version, accept_vulnerable_runtime: acceptVulnerableRuntime, accepted_image_id: acceptedImageId }, `out-${project}`, ok => {
    PHP_SWITCH_ACTIVE.delete(project);
    delete projectSignatures[project];
    setTimeout(loadProjects, ok ? 1500 : 0);
  }, {
    onEvent: (event, body) => phpProgressEvent(project, event, body),
    onExit: (code, body) => {
      if (code !== 0 && !body.querySelector('.output-line-err')) {
        appendLine(body, `Process exited with code ${code}`, true);
      }
    },
    onError: (error, body) => phpProgressEvent(project, { type: 'error', message: error.message }, body),
  });
  initPhpProgress(project, version);
}

function createProject(e) {
  e.preventDefault();
  if (blockedIfBusy()) return;
  const nameInput = document.getElementById('new-name');
  const nameHelp = document.getElementById('new-name-help');
  const name = nameInput.value.trim();
  const blueprint = document.getElementById('new-blueprint').value;
  const php_version = document.getElementById('new-php').value;
  const earlyWpField = document.getElementById('new-wordpress-field');
  const wordpress_version = earlyWpField && !earlyWpField.hidden ? document.getElementById('new-wordpress').value : null;
  let accept_vulnerable_runtime = false;
  let accepted_image_id = '';
  if (php_version === '7.4') {
    const warning = 'WARNING: PHP 7.4 is an unsupported, end-of-life runtime. A verified backport fixes only the documented vulnerabilities. Use it only in an isolated LAB environment that is not exposed to the Internet. You are responsible for the risk.\n\nI understand the risks and accept responsibility for using this runtime.\n\nContinue with this runtime?';
    if (!confirm(warning)) return;
    accept_vulnerable_runtime = true;
    const blueprintItem = BLUEPRINTS.find(item => item.id === blueprint);
    const selectedWp = wordpress_version || blueprintItem?.wordpress || 'latest';
    const suffix = selectedWp === 'latest' ? '' : `-wp${selectedWp}`;
    accepted_image_id = PHP_IMAGE_CATALOG.find(img => img.image_tag === `${php_version}${suffix}`)?.image_id || '';
  }
  const validName = /^[a-z0-9][a-z0-9-]{0,30}$/.test(name);
  nameInput.classList.toggle('input-error', !validName);
  nameHelp.classList.toggle('input-error', !validName);
  if (!validName) {
    nameHelp.textContent = name.includes(' ')
      ? 'Spaces are not allowed in site URLs. Use lowercase letters, numbers and hyphens, for example: primo-test.'
      : 'Use lowercase letters, numbers and hyphens only. Start with a letter or number; maximum 31 characters.';
    nameInput.focus();
    return;
  }
  nameHelp.textContent = 'Lowercase letters, numbers and hyphens only; no spaces. Maximum 31 characters.';
  const btn = document.getElementById('btn-create');
  const result = document.getElementById('deploy-result');
  const notice = document.getElementById('deploy-notice');
  btn.disabled = true;
  DEPLOY_ACTIVE = true;
  result.hidden = true;
  notice.hidden = true;
  notice.classList.remove('cached');
  const php_settings = collectPhpSettings();
  if (php_settings === undefined) return;   // invalid input, message already shown
  const lifetime_days = parseInt(document.getElementById('new-lifetime').value, 10) || 0;
  const install_deploy_plugin = document.getElementById('new-install-deploy').checked;
  const capturedPanel = document.getElementById('captured-panel');
  const deactivate_plugins = !!capturedPanel && !capturedPanel.hidden && document.getElementById('new-deactivate-plugins').checked;
  const groupField = document.getElementById('new-group');
  const group = groupField ? groupField.value.trim() : '';
  streamSSE(`${BASE}/new-project`, { name, blueprint, php_version, wordpress_version, php_settings, lifetime_days, install_deploy_plugin, deactivate_plugins, group, accept_vulnerable_runtime, accepted_image_id }, 'out-new', ok => {
    btn.disabled = false;
    DEPLOY_ACTIVE = false;
    if (ok) {
      const url = `${PLATFORM.sites_url || ''}/${encodeURIComponent(name)}`;
      result.innerHTML = `<strong>Environment ready.</strong><div><a href="${url}/" target="_blank" rel="noopener">Open site ↗</a><a href="${url}/wp-admin/" target="_blank" rel="noopener">WP Admin ↗</a><a href="/manage">Manage environment →</a></div>`;
      result.hidden = false;
    }
  }, {
    // Surface the image-build decision streamed by new-project.sh: the one-off
    // first build per PHP version takes minutes, every later deploy does not.
    onLine: line => {
      const first = line.match(/first use of PHP ([\d.]+)/);
      if (first) {
        notice.hidden = false;
        notice.textContent = `⏳ First deploy on PHP ${first[1]}: its image is being downloaded and built — a one-off step of about 5 minutes. Every later site on PHP ${first[1]} deploys in about 35 seconds.`;
      } else if (/build context changed|forcing a fresh php image/.test(line)) {
        notice.hidden = false;
        notice.textContent = '⏳ The PHP image needs a rebuild (SpawnWP update or forced): this deploy takes about 5 minutes; the next ones about 35 seconds.';
      } else if (/Reusing php image .* \(stale: (\d+) days old\)/.test(line)) {
        const days = line.match(/stale: (\d+) days old/)[1];
        notice.hidden = false;
        notice.textContent = `⚠️ Deploying in about 35 seconds, but this PHP image is ${days} days old — the WordPress inside may be outdated. You can refresh it from the System info tab.`;
      } else if (/Reusing php image/.test(line)) {
        notice.hidden = false;
        notice.classList.add('cached');
        notice.textContent = '⚡ PHP image already built — this deploy should take about 35 seconds.';
      }
    },
  });
}

// ── Per-site PHP settings (deploy form + manage editing) ─────────────────────
const PHP_DEFAULTS = { memory_limit: '256M', upload_max_filesize: '64M', post_max_size: '64M',
  max_execution_time: 120, max_input_vars: 3000, max_input_time: -1, display_errors: false };
const PHP_SIZE_RE = /^[0-9]{1,4}[KMG]$/;

// Reads the deploy form's advanced section. Returns null when everything is at
// the defaults (nothing to send), undefined when a value is invalid (a toast is
// shown unless silent — silent callers just want the modified/unmodified state).
function collectPhpSettings(silent = false) {
  const val = id => document.getElementById(id).value.trim().toUpperCase();
  const num = id => parseInt(document.getElementById(id).value, 10);
  const s = {
    memory_limit: val('php-memory') || '256M',
    upload_max_filesize: val('php-upload') || '64M',
    post_max_size: val('php-post') || '64M',
    max_execution_time: isNaN(num('php-exec')) ? 120 : num('php-exec'),
    max_input_vars: isNaN(num('php-vars')) ? 3000 : num('php-vars'),
    max_input_time: isNaN(num('php-input-time')) ? -1 : num('php-input-time'),
    display_errors: document.getElementById('php-display-errors').checked,
  };
  for (const field of ['memory_limit', 'upload_max_filesize', 'post_max_size']) {
    if (!PHP_SIZE_RE.test(s[field])) {
      if (silent) return s;
      showToast(`Invalid ${field}: use a number with K/M/G unit, e.g. 128M`, true);
      return undefined;
    }
  }
  const unchanged = Object.keys(PHP_DEFAULTS).every(k => s[k] === PHP_DEFAULTS[k]);
  return unchanged ? null : s;
}

async function showPhpIni(name) {
  const body = getOutputBox(`out-${name}`);
  appendLine(body, '⚙️ Loading PHP settings…');
  try {
    const data = await fetch(`${BASE}/php-ini/${encodeURIComponent(name)}`, { cache: 'no-store' }).then(r => r.json());
    body.textContent = '';
    if (!data.supported) {
      appendLine(body, `PHP settings are not available for "${name}": the site was created before SpawnWP 0.3.14. Recreate it to use them.`, true);
      return;
    }
    const s = data.settings;
    const form = document.createElement('div');
    form.className = 'php-advanced-grid php-inline-form';
    form.innerHTML = `
      <label><span>memory_limit</span><input id="pi-memory-${name}" type="text" value="${esc(s.memory_limit)}"></label>
      <label><span>upload_max_filesize</span><input id="pi-upload-${name}" type="text" value="${esc(s.upload_max_filesize)}"></label>
      <label><span>post_max_size</span><input id="pi-post-${name}" type="text" value="${esc(s.post_max_size)}"></label>
      <label><span>max_execution_time</span><input id="pi-exec-${name}" type="number" min="10" max="3600" value="${s.max_execution_time}"></label>
      <label><span>max_input_vars</span><input id="pi-vars-${name}" type="number" min="100" max="100000" value="${s.max_input_vars}"></label>
      <label><span>max_input_time</span><input id="pi-time-${name}" type="number" min="-1" max="3600" value="${s.max_input_time}"></label>
      <label class="php-advanced-check"><input id="pi-errors-${name}" type="checkbox" ${s.display_errors ? 'checked' : ''}><span>display_errors</span></label>`;
    const apply = document.createElement('button');
    apply.className = 'icon-btn sensitive';
    apply.textContent = data.running ? 'Apply (recreates php, ~2s)' : 'Save settings (site stays Down)';
    apply.dataset.running = data.running ? '1' : '0';
    apply.onclick = () => applyPhpIni(name, apply);
    body.appendChild(form);
    body.appendChild(apply);
  } catch (e) {
    appendLine(body, '❌ ' + e.message, true);
  }
}

async function applyPhpIni(name, btn) {
  const val = id => document.getElementById(id).value.trim().toUpperCase();
  const num = id => parseInt(document.getElementById(id).value, 10);
  const payload = {
    memory_limit: val(`pi-memory-${name}`),
    upload_max_filesize: val(`pi-upload-${name}`),
    post_max_size: val(`pi-post-${name}`),
    max_execution_time: num(`pi-exec-${name}`),
    max_input_vars: num(`pi-vars-${name}`),
    max_input_time: num(`pi-time-${name}`),
    display_errors: document.getElementById(`pi-errors-${name}`).checked,
  };
  for (const field of ['memory_limit', 'upload_max_filesize', 'post_max_size']) {
    if (!PHP_SIZE_RE.test(payload[field])) { showToast(`Invalid ${field}: e.g. 128M`, true); return; }
  }
  btn.disabled = true;
  btn.textContent = 'Applying…';
  try {
    const res = await fetch(`${BASE}/php-ini/${encodeURIComponent(name)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || res.statusText);
    showToast(btn.dataset.running === '1'
      ? `PHP settings applied to "${name}"`
      : `PHP settings saved; "${name}" remains Down`);
    closeBox(`out-${name}`);
  } catch (e) {
    showToast(e.message, true);
    btn.disabled = false;
    btn.textContent = btn.dataset.running === '1' ? 'Apply (recreates php, ~2s)' : 'Save settings (site stays Down)';
  }
}

// ── Per-site file manager (jailed inside the site's php container) ────────────
// File names are arbitrary, so handlers are attached in JS (never interpolated
// into inline onclick, which only ever carries the slug-validated site name).
const FM_VIEW_CAP = 1024 * 1024;   // matches the backend inline-view cap (1 MiB)

async function showFiles(name, path = '') {
  const body = getOutputBox(`out-${name}`);
  appendLine(body, '📂 Loading files…');
  let data;
  try {
    const res = await fetch(`${BASE}/files/${encodeURIComponent(name)}?path=${encodeURIComponent(path)}`, { cache: 'no-store' });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || res.statusText);
    data = await res.json();
  } catch (e) { body.textContent = ''; appendLine(body, '❌ ' + e.message, true); return; }
  body.textContent = '';
  body.classList.add('fm-mode');

  const panel = document.createElement('div');
  panel.className = 'fm-panel';

  const bar = document.createElement('div');
  bar.className = 'fm-bar';
  const crumb = document.createElement('div');
  crumb.className = 'fm-crumb';
  const crumbLink = (label, p) => {
    const a = document.createElement('a');
    a.href = '#'; a.textContent = label;
    a.onclick = e => { e.preventDefault(); showFiles(name, p); };
    return a;
  };
  crumb.appendChild(crumbLink('🏠 ' + name, ''));
  let acc = '';
  (data.path ? data.path.split('/') : []).forEach(seg => {
    acc = acc ? acc + '/' + seg : seg;
    crumb.append(' / '); crumb.appendChild(crumbLink(seg, acc));
  });
  bar.appendChild(crumb);

  const actions = document.createElement('div');
  actions.className = 'fm-actions';
  const mkBtn = (label, cls, title, fn) => {
    const b = document.createElement('button');
    b.className = cls; b.textContent = label; if (title) b.title = title;
    b.onclick = fn; return b;
  };
  actions.append(
    mkBtn('⬆ Upload', 'btn-neutral btn-sm sensitive', 'Upload a file here', () => fmUpload(name, data.path)),
    mkBtn('⬆ Upload folder', 'btn-neutral btn-sm sensitive', 'Upload a whole folder here, keeping its structure', () => fmUploadFolder(name, data.path)),
    mkBtn('📁 New folder', 'btn-neutral btn-sm sensitive', 'Create a folder here', () => fmMkdir(name, data.path)),
    mkBtn('⟳', 'icon-btn', 'Refresh', () => showFiles(name, data.path)),
  );
  bar.appendChild(actions);
  panel.appendChild(bar);

  const table = document.createElement('table');
  table.className = 'fm-table';
  for (const ent of data.entries) {
    const join = data.path ? data.path + '/' + ent.name : ent.name;
    const tr = document.createElement('tr');

    const nameTd = document.createElement('td');
    nameTd.className = 'fm-name';
    const icon = ent.type === 'dir' ? '📁' : ent.type === 'link' ? '🔗' : '📄';
    const a = document.createElement('a');
    a.href = '#'; a.textContent = `${icon} ${ent.name}`;
    a.onclick = ent.type === 'dir'
      ? (e => { e.preventDefault(); showFiles(name, join); })
      : (e => { e.preventDefault(); fmView(name, join, ent.size); });
    nameTd.appendChild(a);

    const sizeTd = document.createElement('td');
    sizeTd.className = 'fm-size';
    sizeTd.textContent = ent.type === 'dir' ? '—' : humanBytes(ent.size);

    const timeTd = document.createElement('td');
    timeTd.className = 'fm-time';
    timeTd.textContent = ent.mtime
      ? new Date(ent.mtime * 1000).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' })
      : '';

    const actTd = document.createElement('td');
    actTd.className = 'fm-row-actions';
    if (ent.type !== 'dir') {
      actTd.appendChild(mkBtn('⬇', 'icon-btn', 'Download', () => fmDownload(name, join)));
      if (ent.name.toLowerCase().endsWith('.zip')) {
        actTd.appendChild(mkBtn('📦', 'icon-btn sensitive', 'Extract here', () => fmUnzip(name, join, data.path)));
      }
    }
    actTd.appendChild(mkBtn('✎', 'icon-btn sensitive', 'Rename / move', () => fmRename(name, join, data.path)));
    actTd.appendChild(mkBtn('🗑', 'icon-btn sensitive', 'Delete', () => fmDelete(name, join, ent.type, data.path)));

    tr.append(nameTd, sizeTd, timeTd, actTd);
    table.appendChild(tr);
  }
  const list = document.createElement('div');
  list.className = 'fm-list';
  list.appendChild(table);
  if (!data.entries.length) {
    const empty = document.createElement('div');
    empty.className = 'fm-empty'; empty.textContent = 'Empty folder';
    list.appendChild(empty);
  }
  panel.appendChild(list);
  body.appendChild(panel);
}

function fmDownload(name, path) {
  const a = document.createElement('a');
  a.href = `${BASE}/files/${encodeURIComponent(name)}/download?path=${encodeURIComponent(path)}`;
  a.download = ''; document.body.appendChild(a); a.click(); a.remove();
}

async function fmView(name, path, size) {
  if (size > FM_VIEW_CAP) { showToast('File too large to view — downloading instead'); fmDownload(name, path); return; }
  let data;
  try {
    const res = await fetch(`${BASE}/files/${encodeURIComponent(name)}/read?path=${encodeURIComponent(path)}`, { cache: 'no-store' });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || res.statusText);
    data = await res.json();
  } catch (e) { showToast(e.message, true); return; }
  const body = document.getElementById(`out-${name}-body`);
  body.textContent = '';
  body.classList.add('fm-mode');
  const dir = path.split('/').slice(0, -1).join('/');
  const wrap = document.createElement('div');
  wrap.className = 'fm-editor';
  const head = document.createElement('div');
  head.className = 'fm-editor-head';
  const back = document.createElement('a');
  back.href = '#'; back.textContent = '← Back'; back.onclick = e => { e.preventDefault(); showFiles(name, dir); };
  const title = document.createElement('span');
  title.className = 'fm-editor-title'; title.textContent = path;
  head.append(back, title);
  wrap.appendChild(head);
  if (data.binary) {
    const p = document.createElement('p');
    p.className = 'fm-binary'; p.textContent = 'Binary file — use Download to save it.';
    const dl = document.createElement('button');
    dl.className = 'btn-neutral btn-sm'; dl.textContent = '⬇ Download'; dl.onclick = () => fmDownload(name, path);
    wrap.append(p, dl);
  } else {
    const ta = document.createElement('textarea');
    ta.className = 'fm-textarea'; ta.spellcheck = false; ta.value = data.content;
    const save = document.createElement('button');
    save.className = 'btn-primary btn-sm sensitive'; save.textContent = '💾 Save';
    save.onclick = () => fmSave(name, path, ta, save);
    wrap.append(ta, save);
  }
  body.appendChild(wrap);
}

async function fmSave(name, path, ta, btn) {
  btn.disabled = true; btn.textContent = 'Saving…';
  try {
    const res = await sensitiveFetch(`${BASE}/files/${encodeURIComponent(name)}/write`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, content: ta.value }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || res.statusText);
    showToast(`Saved ${path}`);
  } catch (e) { showToast(e.message, true); }
  btn.disabled = false; btn.textContent = '💾 Save';
}

async function fmMkdir(name, dir) {
  const folder = prompt('New folder name:');
  if (!folder) return;
  await fmMutate(name, 'mkdir', { path: dir ? dir + '/' + folder : folder }, dir, `Created ${folder}`);
}

async function fmRename(name, path, dir) {
  const to = prompt('Rename / move to (path relative to the site root):', path);
  if (!to || to === path) return;
  await fmMutate(name, 'rename', { path, to }, dir, `Moved to ${to}`);
}

async function fmDelete(name, path, type, dir) {
  if (!confirm(`Delete ${type === 'dir' ? 'folder' : 'file'} "${path}"? This cannot be undone.`)) return;
  await fmMutate(name, 'delete', { path }, dir, `Deleted ${path}`);
}

async function fmMutate(name, verb, payload, dir, okMsg) {
  try {
    const res = await sensitiveFetch(`${BASE}/files/${encodeURIComponent(name)}/${verb}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || res.statusText);
    showToast(okMsg);
    showFiles(name, dir);
  } catch (e) { showToast(e.message, true); }
}

function fmUpload(name, dir) {
  const input = document.createElement('input');
  input.type = 'file';
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    showToast(`Uploading ${file.name}…`);
    try {
      const url = `${BASE}/files/${encodeURIComponent(name)}/upload`
        + `?path=${encodeURIComponent(dir || '')}&filename=${encodeURIComponent(file.name)}`;
      const res = await sensitiveFetch(url, { method: 'POST', body: file });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || res.statusText);
      showToast(`Uploaded ${file.name}`);
      showFiles(name, dir);
    } catch (e) { showToast(e.message, true); }
  };
  input.click();
}

async function fmUploadOne(name, dir, file, relativePath) {
  // Reuses the single-file endpoint: the folder tree is rebuilt client-side.
  const targetDir = relativePath ? joinPath(dir, relativePath) : (dir || '');
  const url = `${BASE}/files/${encodeURIComponent(name)}/upload`
    + `?path=${encodeURIComponent(targetDir)}&filename=${encodeURIComponent(file.name)}`;
  const res = await sensitiveFetch(url, { method: 'POST', body: file });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.detail || res.statusText);
  }
}

function joinPath(a, b) { return [a, b].filter(Boolean).join('/'); }

function fmUploadFolder(name, dir) {
  const input = document.createElement('input');
  input.type = 'file';
  input.webkitdirectory = true;
  input.multiple = true;
  input.onchange = async () => {
    const files = Array.from(input.files || []);
    if (!files.length) return;

    // webkitRelativePath is "<picked folder>/sub/dir/file.ext": everything up to
    // the last segment is the folder this file belongs in.
    const dirs = new Set();
    for (const f of files) {
      const parts = (f.webkitRelativePath || f.name).split('/').slice(0, -1);
      for (let i = 1; i <= parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
    }

    let done = 0;
    showToast(`Uploading ${files.length} file(s)…`);
    try {
      // mkdir is already "-p", but the folders are created deepest-last so an
      // empty directory in the tree survives even if it holds no files.
      for (const d of Array.from(dirs).sort()) {
        const res = await sensitiveFetch(`${BASE}/files/${encodeURIComponent(name)}/mkdir`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: joinPath(dir, d) }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(`Could not create folder "${d}": ${data.detail || res.statusText}`);
        }
      }
      // Serialised on purpose: parallel uploads would fight over guard_not_busy().
      for (const f of files) {
        const parts = (f.webkitRelativePath || f.name).split('/').slice(0, -1);
        await fmUploadOne(name, dir, f, parts.join('/'));
        done++;
        if (done % 5 === 0 || done === files.length) {
          showToast(`Uploading… ${done}/${files.length}`);
        }
      }
      showToast(`Uploaded ${done} file(s)`);
    } catch (e) {
      showToast(`Stopped after ${done}/${files.length}: ${e.message}`, true);
    }
    showFiles(name, dir);
  };
  input.click();
}

async function fmUnzip(name, path, dir) {
  if (!confirm(`Extract "${path}" here?\n\nExisting files with the same names will be overwritten.`)) return;
  showToast('Extracting…');
  try {
    const res = await sensitiveFetch(`${BASE}/files/${encodeURIComponent(name)}/unzip`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || res.statusText);
    showToast(`Extracted ${data.entries} entr${data.entries === 1 ? 'y' : 'ies'}`);
    showFiles(name, dir);
  } catch (e) { showToast(e.message, true); }
}

// ── Temporary sites: expiry badge + extend/make-permanent ────────────────────
function expiryBadge(p) {
  if (!p.expires_at) return '';
  const cls = p.days_left < 1 ? 'badge-red' : 'badge-yellow';
  const left = p.days_left < 1 ? `${Math.max(1, Math.round(p.days_left * 24))}h` : `${Math.round(p.days_left)}d`;
  return `<span class="badge ${cls}" title="Temporary site: destroyed automatically when it expires (no backups). Use ⏳ Lifetime to extend it.">⏳ expires in ${left}</span> `;
}

async function showExpiry(name, daysLeft) {
  const body = getOutputBox(`out-${name}`);
  appendLine(body, `⏳ "${name}" is a temporary site: it will be destroyed automatically in about ${daysLeft < 1 ? Math.max(1, Math.round(daysLeft * 24)) + ' hours' : Math.round(daysLeft) + ' days'} (no backups are kept).`);
  const wrap = document.createElement('div');
  wrap.className = 'php-inline-form';
  const extend = (days, label) => {
    const btn = document.createElement('button');
    btn.className = 'icon-btn';
    btn.textContent = label;
    btn.onclick = async () => {
      try {
        const res = await fetch(`${BASE}/expiry/${encodeURIComponent(name)}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lifetime_days: days }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || res.statusText);
        showToast(days === 0 ? `"${name}" is now permanent` : `"${name}" now expires in ${days} day${days === 1 ? '' : 's'}`);
        closeBox(`out-${name}`);
        loadProjects();
      } catch (e) { showToast(e.message, true); }
    };
    return btn;
  };
  wrap.append(extend(1, '+ 1 day from now'), document.createTextNode(' '),
              extend(7, '+ 7 days from now'), document.createTextNode(' '),
              extend(30, '+ 30 days from now'), document.createTextNode(' '),
              extend(0, 'Make permanent'));
  body.appendChild(wrap);
}

// ── Adminer (auto-login via bridge page served by the cockpit) ───────────────
function openAdminer(name) {
  window.open(`${BASE}/db/${name}/login`, '_blank', 'noopener');
}

// ── WordPress admin credentials (read from the site's .env) ───────────────────
async function showWpAdmin(name) {
  const body = getOutputBox(`out-${name}`);
  appendLine(body, '🔑 Fetching WordPress admin credentials…');
  try {
    const res = await fetch(`${BASE}/wp/${name}/admin`, { cache: 'no-store' });
    if (!res.ok) {
      appendLine(body, `❌ Error ${res.status}` + (res.status === 401 ? ' — sign in again' : ''), true);
      return;
    }
    const d = await res.json();
    body.textContent = '';
    appendLine(body, `URL:      ${d.url}`);
    appendLine(body, `User:     ${d.user}`);
    appendLine(body, `Password: ${d.password}`);
    if (d.email) appendLine(body, `Email:    ${d.email}`);
    appendLine(body, '');
    appendLine(body, '⧉ top-right copies everything · 🔓 copy only the password ↓');
    // button to copy only the password
    const btn = document.createElement('button');
    btn.className = 'icon-btn';
    btn.textContent = '🔓 Copy password';
    btn.style.marginTop = '8px';
    btn.onclick = () => navigator.clipboard.writeText(d.password)
      .then(() => showToast('Password copied to clipboard'));
    body.appendChild(btn);
    body.appendChild(await magicLoginControls(name));
  } catch (e) {
    appendLine(body, '❌ ' + e.message, true);
  }
}

// ── Magic login ──────────────────────────────────────────────────────────────
// Off by default: it bypasses the WordPress login, so the mu-plugin only exists
// on sites where it has been switched on explicitly.
async function magicLoginControls(name) {
  const wrap = document.createElement('div');
  wrap.style.cssText = 'margin-top:12px;padding-top:10px;border-top:1px solid var(--surface2);display:flex;align-items:center;gap:10px;flex-wrap:wrap';
  let enabled = false;
  try {
    const res = await fetch(`${BASE}/wp/${encodeURIComponent(name)}/autologin`, { cache: 'no-store' });
    if (res.ok) enabled = (await res.json()).enabled;
  } catch (e) { /* leave it off: the toggle below can still turn it on */ }

  const go = document.createElement('button');
  go.className = 'btn-primary btn-sm';
  go.textContent = '🔑 Magic login';
  go.title = 'Open wp-admin already signed in, with a single-use link';
  go.disabled = !enabled;
  go.onclick = async () => {
    go.disabled = true;
    try {
      const res = await fetch(`${BASE}/wp/${encodeURIComponent(name)}/magic-login`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || res.statusText);
      window.open(data.url, '_blank', 'noopener');
      showToast(`Signing in… the link dies in ${data.expires_in}s or on first use`);
    } catch (e) { showToast(e.message, true); }
    go.disabled = false;
  };

  const toggle = document.createElement('button');
  toggle.className = 'btn-neutral btn-sm sensitive';
  const paint = () => {
    toggle.textContent = enabled ? 'Disable magic login' : 'Enable magic login';
    toggle.title = enabled
      ? 'Remove the auto-login mu-plugin from this site'
      : 'Install the auto-login mu-plugin on this site (it bypasses the WordPress login)';
    go.disabled = !enabled;
  };
  paint();
  toggle.onclick = async () => {
    const turningOn = !enabled;
    if (turningOn && !confirm('Enable magic login on this site?\n\nIt installs a must-use plugin that signs a user in from a single-use link, bypassing the WordPress login form. Only enable it on sites you control.')) return;
    toggle.disabled = true;
    try {
      const res = await sensitiveFetch(`${BASE}/wp/${encodeURIComponent(name)}/autologin`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: turningOn }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || res.statusText);
      enabled = data.enabled;
      paint();
      showToast(enabled ? 'Magic login enabled' : 'Magic login disabled');
    } catch (e) { showToast(e.message, true); }
    toggle.disabled = false;
  };

  wrap.append(go, toggle);
  return wrap;
}

// ── Snapshot / Restore ───────────────────────────────────────────────────────
function fmtSnapTs(ts) {
  const m = ts.match(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/);
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}` : ts;
}
function fmtKB(kb) { return kb >= 1024 ? (kb / 1024).toFixed(1) + ' MB' : kb + ' KB'; }

async function showSnapshots(name) {
  const body = getOutputBox(`out-${name}`);
  appendLine(body, '🕘 Loading snapshots…');
  try {
    const res = await fetch(`${BASE}/snapshots/${name}`, { cache: 'no-store' });
    if (!res.ok) { appendLine(body, `❌ Error ${res.status}` + (res.status === 401 ? ' — sign in again' : ''), true); return; }
    renderSnapshots(name, body, await res.json());
  } catch (e) { appendLine(body, '❌ ' + e.message, true); }
}

function renderSnapshots(name, body, snaps) {
  body.textContent = '';
  if (!snaps.length) {
    appendLine(body, 'No snapshots: create one with 💾 Snapshot (saves DB + uploads).');
    return;
  }
  const head = document.createElement('div');
  head.style.cssText = 'margin-bottom:8px;color:var(--muted)';
  head.textContent = `${snaps.length} snapshot(s) — “Restore” overwrites the site's current state:`;
  body.appendChild(head);
  for (const s of snaps) {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;gap:10px;padding:5px 0;border-top:1px solid var(--surface2)';
    const info = document.createElement('span');
    info.style.cssText = 'flex:1;font-family:monospace;font-size:12px';
    // The label is user-supplied: build it as a text node, never as innerHTML.
    const labelSpan = document.createElement('span');
    labelSpan.style.cssText = 'font-weight:600';
    labelSpan.textContent = s.label || '';
    const meta = document.createElement('span');
    meta.innerHTML = `${fmtSnapTs(s.name)} <span style="color:var(--muted)">· DB ${fmtKB(s.db_kb)}${s.has_files ? ' · 📦 ' + fmtKB(s.files_kb) : ''}</span>`;
    if (s.label) { info.appendChild(labelSpan); info.appendChild(document.createElement('br')); }
    info.appendChild(meta);
    info.title = 'Double-click to name this snapshot';
    info.ondblclick = () => promptSnapshotLabel(name, s.name, s.label || '');

    const rename = document.createElement('button');
    rename.className = 'btn-neutral btn-sm';
    rename.textContent = '✏️';
    rename.title = s.label ? 'Rename this snapshot' : 'Name this snapshot';
    rename.onclick = () => promptSnapshotLabel(name, s.name, s.label || '');

    const btn = document.createElement('button');
    btn.className = 'btn-danger btn-sm sensitive';
    btn.textContent = '↩ Restore';
    btn.onclick = () => doRestore(name, s.name, s.has_files);

    const del = document.createElement('button');
    del.className = 'btn-danger btn-sm sensitive';
    del.textContent = '🗑';
    del.title = 'Delete this snapshot';
    del.onclick = () => doDeleteSnapshot(name, s.name, s.label || '', s.has_files);

    row.appendChild(info);
    row.appendChild(rename);
    row.appendChild(btn);
    row.appendChild(del);
    body.appendChild(row);
  }
}

async function promptSnapshotLabel(name, snapshot, current) {
  const label = prompt(`Name for snapshot ${fmtSnapTs(snapshot)}\n\n(empty removes the name)`, current);
  if (label === null) return;   // cancelled — leave the label untouched
  try {
    const res = await fetch(`${BASE}/snapshots/label`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project: name, snapshot, label }),
    });
    if (!res.ok) { showToast(`Could not save the name (error ${res.status})`, true); return; }
    showToast(label.trim() ? 'Snapshot named' : 'Name removed');
    showSnapshots(name);
  } catch (e) { showToast('❌ ' + e.message, true); }
}

async function doDeleteSnapshot(name, snapshot, label, hasFiles) {
  if (blockedIfBusy()) return;
  const what = label ? `“${label}” (${fmtSnapTs(snapshot)})` : fmtSnapTs(snapshot);
  const contents = hasFiles ? 'database and uploads' : 'database';
  if (!confirm(`⚠️ DELETE snapshot ${what}\n\nThis permanently removes the ${contents} saved in it.\nYou will no longer be able to restore the site to that point.\n\nProceed?`)) return;
  try {
    const res = await sensitiveFetch(`${BASE}/snapshots/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project: name, snapshot }),
    });
    if (!res.ok) { showToast(`Could not delete the snapshot (error ${res.status})`, true); return; }
    showToast('Snapshot deleted');
    showSnapshots(name);
  } catch (e) { showToast('❌ ' + e.message, true); }
}

function doRestore(name, snapshot, hasFiles) {
  if (blockedIfBusy()) return;
  const what = hasFiles ? 'the DATABASE and UPLOADS' : 'the DATABASE';
  if (!confirm(`⚠️ RESTORE snapshot ${snapshot}\n\nThis will overwrite ${what} of site "${name}", rolling it back to that point.\nAny later changes will be lost.\n\nProceed?`)) return;
  streamSSE(`${BASE}/restore`, { project: name, snapshot }, `out-${name}`, ok => {
    if (ok) { showToast(`Snapshot ${snapshot} restored`); setTimeout(() => loadProjects(true), 1500); }
  });
}

// ── Site destruction (irreversible, double confirm; only when site is Down) ──
function destroyProject(name) {
  if (blockedIfBusy()) return;
  const warn = `⚠️ IRREVERSIBLE DESTRUCTION\n\n`
    + `You are about to COMPLETELY delete site "${name}":\n`
    + `  • Docker containers and volumes (database + all files)\n`
    + `  • directory /srv/${name}\n`
    + `  • the site's Nginx block\n\n`
    + `This operation is NOT reversible and cannot be undone.\n`
    + `Press OK to continue.`;
  if (!confirm(warn)) return;
  const typed = prompt(`Final confirmation: type the site name “${name}” exactly to destroy it.`);
  if (typed === null) return;
  if (typed.trim() !== name) { showToast('Name mismatch: destruction cancelled', true); return; }
  // Keep the card (and its live destroy log) on screen while the stream runs;
  // loadProjects skips removing a card that is in DESTROYING.
  DESTROYING.add(name);
  const stopRefresh = monitorProjectRefresh();
  streamSSE(`${BASE}/destroy`, { name, confirm: name }, `out-${name}`, ok => {
    DESTROYING.delete(name);
    stopRefresh();
    if (ok) {
      showToast(`Site "${name}" destroyed`);
      // Remove the now-gone site once its log has finished streaming.
      const card = document.getElementById(`card-${name}`);
      if (card) card.remove();
      delete projectSignatures[name];
      delete dbCache[name];
      const set = collapsedSet();
      if (set.delete(name)) saveCollapsed(set);
      updateProjectsEmptyState();
    }
  });
}

// ── System info: PHP image inventory ─────────────────────────────────────────
async function loadSystemInfo() {
  try {
    const [imagesData, disk, settings, adminer] = await Promise.all([
      fetch(`${BASE}/images`, { cache: 'no-store' }).then(r => r.json()),
      fetch(`${BASE}/disk`, { cache: 'no-store' }).then(r => r.json()),
      fetch(`${BASE}/images/settings`, { cache: 'no-store' }).then(r => r.json()),
      fetch(`${BASE}/images/adminer`, { cache: 'no-store' }).then(r => r.json()),
    ]);
    renderImages(imagesData);
    const adminerEl = document.getElementById('adminer-image-status');
    if (adminerEl) adminerEl.textContent = adminer.status === 'prepared'
      ? `Prepared: Adminer ${adminer.adminer_version} · PHP ${adminer.php_full_version}. Apply it separately to each site.`
      : 'Prepare a verified Adminer 6 image before applying an update to a site.';
    renderDockerDisk(disk);
    document.getElementById('gc-days').value = settings.autodelete_days;
  } catch (e) {
    const alertBox = document.getElementById('images-alert');
    alertBox.hidden = false;
    alertBox.textContent = 'Unable to load system info: ' + e.message;
  }
}

function renderImages(data) {
  const body = document.getElementById('images-body');
  if (!data.images.length) {
    body.innerHTML = '<tr><td colspan="5">No PHP images yet — the first deploy will build one.</td></tr>';
    return;
  }
  body.innerHTML = data.images.map(img => {
    const age = img.stale
      ? `<span class="badge badge-yellow" title="Older than ${data.stale_days} days: the WordPress inside may be outdated. Refresh to update it.">${img.age_days}d — stale</span>`
      : `<span class="badge badge-green">${img.age_days}d</span>`;
    const used = img.used_by.length
      ? img.used_by.map(esc).join(', ')
      : '<span class="badge badge-gray">no sites</span>';
    const delBtn = img.used_by.length
      ? `<button class="btn-neutral btn-sm" disabled title="In use by ${esc(img.used_by.join(', '))} — cannot be deleted">Delete</button>`
      : `<button class="btn-neutral btn-sm" onclick="deleteImage('${esc(img.image_tag)}')">Delete</button>`;
    // A site that pins a WordPress version gets its own image: show which, so two
    // rows reading "PHP 8.4" are not a mystery.
    const wp = img.wp_version === 'latest'
      ? ''
      : ` <span class="badge badge-gray" title="This image bakes in WordPress ${esc(img.wp_version)}, pinned by a blueprint">WP ${esc(img.wp_version)}</span>`;
    const security = img.status === 'patched'
      ? `<span class="badge badge-green" title="Build passed the fixed PHP release floor">Patched</span>`
      : img.status === 'vulnerable'
        ? `<span class="badge badge-red" title="PHP ${esc(img.php_full_version)} is below the fixed release floor">Vulnerable</span>`
        : `<span class="badge badge-yellow" title="This image has no verified SpawnWP security metadata">Unverified</span>`;
    return `<tr><td><b>PHP ${esc(img.php_version)}</b>${wp}<br>${security}${img.php_full_version ? ` <small>${esc(img.php_full_version)}</small>` : ''}</td><td>${img.size_gb} GB</td><td>${age}</td><td>${used}</td>
      <td class="table-actions"><button class="btn-neutral btn-sm sensitive" onclick="refreshImage('${esc(img.php_version)}','${esc(img.wp_version)}')" title="Build this PHP and WordPress image from the current base (~5 min)">Prepare update</button>${delBtn}</td></tr>`;
  }).join('');
}

function renderDockerDisk(data) {
  const el = document.getElementById('docker-disk');
  const rows = data.docker.map(d =>
    `<tr><td>${esc(d.type)}</td><td>${d.size_gb} GB</td><td>${d.reclaimable_gb} GB reclaimable</td></tr>`).join('');
  el.innerHTML = `<table class="svc-table"><thead><tr><th>Type</th><th>Size</th><th>Reclaimable</th></tr></thead>
    <tbody>${rows}</tbody></table>
    <p class="field-help">Host filesystem: ${data.fs.used_gb} GB used of ${data.fs.total_gb} GB (${data.fs.free_gb} GB free).
    Reclaimable build cache is trimmed automatically after builds and weekly.</p>`;
}

function refreshImage(version, wordpressVersion = 'latest') {
  if (blockedIfBusy()) return;
  if (!confirm(`Build the PHP ${version} image for WordPress ${wordpressVersion} from the latest base?\n\nThis prepares an image and does not change running sites. Applying it is a separate action.`)) return;
  streamSSE(`${BASE}/images/refresh`, { php_version: version, wordpress_version: wordpressVersion }, 'out-system', ok => {
    if (ok) showToast(`PHP ${version} image prepared`);
    loadSystemInfo();
  });
}

function refreshAdminerImage() {
  if (blockedIfBusy()) return;
  if (!confirm('Pull and verify the latest Adminer image?\n\nThis prepares the shared image only. Running Adminer containers stay unchanged until updated site by site.')) return;
  streamSSE(`${BASE}/images/refresh-adminer`, {}, 'out-system', ok => {
    if (ok) showToast('Adminer 6 image prepared and PHP verified');
    loadSystemInfo();
  });
}

async function updateAdminer(project) {
  if (blockedIfBusy() || adminerUpdating.has(project)) return;
  if (!confirm(`Download, verify and apply Adminer for ${project}?\n\nOnly Adminer will briefly restart. Stopped services stay stopped until the next start.`)) return;
  adminerUpdating.add(project);
  const button = document.querySelector(`#top-${CSS.escape(project)} button[onclick^="updateAdminer("]`);
  if (button) {
    button.disabled = true;
    button.textContent = 'Updating…';
  }
  try {
    const response = await fetch(`${BASE}/adminer-update`, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({project}),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || 'Unable to update Adminer');
    const action = data.status === 'selected' ? 'selected for next start' : data.status === 'unchanged' ? 'already running' : 'applied';
    showToast(`Adminer ${data.adminer_version} ${action} · PHP ${data.php_full_version} verified`);
    adminerFailed.delete(project);
  } catch (error) {
    adminerFailed.add(project);
    showToast(error.message, true);
  } finally {
    adminerUpdating.delete(project);
    delete projectSignatures[project];
    await loadProjects();
  }
}

// tag is the image tag, e.g. "8.4" or "8.4-wp7.0.1" — not just the PHP version,
// because a pinned-WordPress blueprint has an image of its own.
async function deleteImage(tag) {
  if (blockedIfBusy()) return;
  const warn = `Delete the PHP image ${tag}?\n\n`
    + `It frees its disk space, but the NEXT deploy on ${tag} will rebuild it from scratch (about 5 minutes instead of ~35 seconds).\n\n`
    + `Type “${tag}” to confirm.`;
  const typed = prompt(warn);
  if (typed === null) return;
  if (typed.trim() !== tag) { showToast('Tag mismatch: deletion cancelled', true); return; }
  try {
    const res = await sensitiveFetch(`${BASE}/images/delete`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image_tag: tag, confirm: typed.trim() }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(payload.detail || res.statusText);
    showToast(`Image ${tag} deleted`);
  } catch (e) {
    showToast(e.message, true);
  }
  loadSystemInfo();
}

async function saveImageGc() {
  const days = parseInt(document.getElementById('gc-days').value, 10);
  if (isNaN(days) || days < 0 || days > 365) { showToast('Enter a number of days between 0 and 365', true); return; }
  try {
    const res = await fetch(`${BASE}/images/settings`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autodelete_days: days }),
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || res.statusText);
    showToast(days === 0 ? 'Auto-delete disabled (manual only)' : `Unused images will be deleted after ${days} days`);
  } catch (e) {
    showToast(e.message, true);
  }
}

// ── System: blueprint capture ────────────────────────────────────────────────
async function loadBlueprintCapture() {
  const box = document.getElementById('bp-connections');
  const list = document.getElementById('bp-blueprints');
  if (!box) return;
  try {
    const [pairings, catalog] = await Promise.all([
      fetch(`${BASE}/blueprint-pairings`, { cache: 'no-store' }).then(r => r.json()),
      fetch(`${BASE}/blueprints`, { cache: 'no-store' }).then(r => r.json()),
    ]);
    const rows = (pairings.connections || []).map(connection => {
      const status = connection.status === 'active'
        ? '<span class="badge badge-green">connected</span>'
        : `<span class="badge badge-yellow">pending · expires ${new Date(connection.pair_expires * 1000).toLocaleTimeString()}</span>`;
      const client = connection.connection_kind === 'local_module'
        ? `${esc(connection.label || connection.module_id)} <span class="badge badge-gray">local module</span>`
        : esc(connection.remote_host || connection.label || connection.id.slice(0, 8));
      return `<tr><td>${client}</td><td><span class="badge badge-gray">${esc(connection.scope || 'ingest')}</span></td><td>${status}</td>
        <td>${new Date(connection.created_at * 1000).toLocaleDateString()}</td>
        <td><button class="btn-neutral btn-sm" onclick="revokeBlueprintConnection('${esc(connection.id)}')">Revoke</button></td></tr>`;
    }).join('');
    box.innerHTML = rows
      ? `<table class="svc-table"><thead><tr><th>Client</th><th>Scope</th><th>Status</th><th>Created</th><th></th></tr></thead><tbody>${rows}</tbody></table>`
      : '<p class="field-help">No connections yet.</p>';
    const templates = (catalog.blueprints || []).filter(item => item.schema_version === 2);
    list.innerHTML = templates.length
      ? `<table class="svc-table"><thead><tr><th>Blueprint</th><th>Size</th><th>Captured</th><th></th></tr></thead><tbody>${templates.map(item =>
        `<tr><td><b>${esc(item.name)}</b> <span class="badge badge-gray">${esc(item.version)}</span> <small>${esc(item.id)}</small></td>
          <td>${humanBytes(item.payload.bytes)}</td><td>${esc(item.created_at.replace('T', ' ').replace('Z', ' UTC'))}</td>
          <td><button class="btn-neutral btn-sm" onclick="deleteContentBlueprint('${esc(item.id)}')">Delete</button></td></tr>`).join('')}</tbody></table>`
      : '<p class="field-help">No content blueprints yet. Pair a configured site, then press “Create blueprint” in the SpawnWP Deploy plugin.</p>';
  } catch (error) {
    box.innerHTML = `<p class="field-help">Unable to load blueprint capture: ${esc(error.message)}</p>`;
  }
}

async function generateBlueprintPairing() {
  return generateMachinePairing('ingest');
}

async function generateProvisionPairing() {
  return generateMachinePairing('provision');
}

async function generateMachinePairing(scope) {
  try {
    const response = await sensitiveFetch(`${BASE}/blueprint-pairings`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.detail || response.statusText);
    document.getElementById('bp-bundle-box').hidden = false;
    document.getElementById('bp-bundle').value = payload.bundle;
    document.getElementById('bp-bundle-expiry').textContent =
      scope === 'provision'
        ? `Give this code to the trusted API integrator. It grants provisioning only after pairing and expires ${new Date(payload.expires * 1000).toLocaleString()}.`
        : `Paste this code in the SpawnWP Deploy plugin on the site to capture. Expires ${new Date(payload.expires * 1000).toLocaleString()}.`;
    loadBlueprintCapture();
  } catch (error) { showToast(error.message, true); }
}

async function revokeBlueprintConnection(id) {
  if (!confirm('Revoke this machine connection? It will immediately lose its current API access.')) return;
  try {
    const response = await fetch(`${BASE}/blueprint-connections/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).detail || response.statusText);
    showToast('Connection revoked');
  } catch (error) { showToast(error.message, true); }
  loadBlueprintCapture();
}

async function deleteContentBlueprint(id) {
  if (!confirm(`Delete the content blueprint “${id}” and its captured payload?\n\nExisting sites are not affected; you can re-capture it from the source site at any time.`)) return;
  try {
    const response = await fetch(`${BASE}/blueprints/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).detail || response.statusText);
    showToast('Blueprint deleted');
  } catch (error) { showToast(error.message, true); }
  loadBlueprintCapture();
}

// ── Boot ─────────────────────────────────────────────────────────────────────
updateClock();
loadPlatform();
if (document.body.dataset.page === 'deploy') { loadBlueprints(); loadGroupNames(); }
if (document.body.dataset.page === 'manage') {
  const groupbySelect = document.getElementById('sites-groupby');
  if (groupbySelect) groupbySelect.value = groupBy();   // restore the remembered mode
  loadProjects();
  checkPasskeyNudge();
}
if (document.body.dataset.page === 'system') { loadSystemInfo(); loadBlueprintCapture(); }

let MODULE_OPERATION_TIMER = null;
const MODULE_SOURCE_BY_ID = {};
let MARKETPLACE_MODULES = [];
let INSTALLED_MODULES = [];
let MARKETPLACE_INSTALLED = [];

function toggleModuleInstall(force) {
  const form = document.getElementById('module-install-form');
  if (!form) return;
  form.hidden = force === undefined ? !form.hidden : !force;
  if (!form.hidden) form.querySelector('input')?.focus();
}

function moduleStatusBadge(status) {
  const map = { active: ['Active', 'badge-green'], disabled: ['Disabled', 'badge-gray'], error: ['Error', 'badge-red'], updating: ['Updating', 'badge-yellow'] };
  const item = map[status] || ['Installed', 'badge-gray'];
  return `<span class="badge ${item[1]}"><span class="dot"></span>${item[0]}</span>`;
}

function moduleActionLabel(action) {
  return ({ enable: 'Enable', disable: 'Disable', update: 'Update', uninstall: 'Uninstall', 'purge-uninstall': 'Purge uninstall' })[action] || action;
}

async function runModuleAction(id, action, recordedSource) {
  if (action === 'disable' && !confirm('Disable this module? Its services and routes will stop, but installed files and existing core-managed sites will remain.')) return;
  const forceUninstall = action === 'force-uninstall';
  const purgeUninstall = action === 'purge-uninstall';
  if ((action === 'uninstall' || forceUninstall || purgeUninstall) && !confirm(
    purgeUninstall
      ? 'Purge uninstall this module? This permanently deletes its campaigns, settings and database. Existing active demos must expire first. This cannot be undone.'
      : forceUninstall
        ? 'Force uninstall this module? This bypasses its active-resource safety check and removes its integration.'
        : 'Uninstall this module? Its code, routes, services and module credentials will be removed, while campaigns and settings are kept for a future reinstall.')) return;
  // Without an explicit source, the server resolves the latest compatible,
  // entitled release. Never silently reinstall the originally recorded URL.
  const method = (action === 'uninstall' || forceUninstall || purgeUninstall) ? 'DELETE' : 'POST';
  let endpoint = (action === 'uninstall' || forceUninstall || purgeUninstall) ? `${BASE}/modules/${encodeURIComponent(id)}` : `${BASE}/modules/${encodeURIComponent(id)}/${action}`;
  if (forceUninstall) endpoint += '?force=true';
  if (purgeUninstall) endpoint += '?purge=true';
  if (action === 'update' && recordedSource) endpoint += `?source=${encodeURIComponent(recordedSource)}`;
  try {
    const response = await sensitiveFetch(endpoint, { method });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.detail || response.statusText || `Unable to ${action} module`);
    showToast(`${moduleActionLabel(forceUninstall ? 'uninstall' : action)} started`);
    watchModuleOperation(payload.id);
  } catch (error) { showToast(error.message, true); }
}

async function watchModuleOperation(id) {
  if (!id) return;
  if (MODULE_OPERATION_TIMER) clearTimeout(MODULE_OPERATION_TIMER);
  const poll = async () => {
    try {
      const response = await fetch(`${BASE}/modules/operations/${encodeURIComponent(id)}`, { cache: 'no-store' });
      const operation = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(operation.detail || response.statusText);
      const root = document.getElementById('modules-list');
      if (root && operation.state === 'failed') {
        const error = document.createElement('div');
        error.className = 'module-operation error';
        error.textContent = operation.error || 'Module operation failed';
        if (operation.action === 'uninstall' && /active|force|work/i.test(operation.error || '')) {
          const force = document.createElement('button');
          force.className = 'btn-danger btn-sm'; force.type = 'button'; force.textContent = 'Force uninstall';
          force.onclick = () => runModuleAction(operation.module_id, 'force-uninstall');
          error.appendChild(document.createTextNode(' ')); error.appendChild(force);
        }
        root.prepend(error);
      }
      if (operation.state === 'succeeded') { showToast(operation.message || 'Module operation completed'); loadModules(); loadMarketplace(); return; }
      if (operation.state === 'failed') { showToast(operation.error || 'Module operation failed', true); setTimeout(() => { loadModules(); loadMarketplace(); }, 4000); return; }
      if (root) {
        const existing = root.querySelector('.module-operation:not(.error)');
        if (existing) existing.textContent = operation.message || 'Module operation in progress…';
        else { const info = document.createElement('div'); info.className = 'module-operation'; info.textContent = operation.message || 'Module operation in progress…'; root.prepend(info); }
      }
      MODULE_OPERATION_TIMER = setTimeout(poll, 900);
    } catch (error) { showToast(error.message, true); }
  };
  poll();
}

async function submitModuleInstall(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const button = form.querySelector('button[type=submit]');
  button.disabled = true; button.textContent = 'Uploading…';
  try {
    const response = await sensitiveFetch(`${BASE}/modules/install`, { method: 'POST', body: data });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.detail || response.statusText || 'Unable to install module');
    form.reset(); toggleModuleInstall(false); showToast('Module installation started'); watchModuleOperation(payload.id);
  } catch (error) { showToast(error.message, true); }
  finally { button.disabled = false; button.textContent = 'Upload and install'; }
}

async function loadModules() {
  const root = document.getElementById('modules-list');
  if (!root) return;
  root.setAttribute('aria-busy', 'true');
  root.innerHTML = '<div class="module-skeleton" aria-hidden="true"><span class="module-skeleton-line module-skeleton-title"></span><span class="module-skeleton-line"></span><span class="module-skeleton-line module-skeleton-short"></span></div>';
  const summary = document.getElementById('modules-summary');
  if (summary) summary.innerHTML = '';
  try {
    const response = await fetch(`${BASE}/modules`, { cache: 'no-store' });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.detail || response.statusText || 'Unable to load modules');
    const modules = payload.modules || [];
    INSTALLED_MODULES = modules;
    Object.keys(MODULE_SOURCE_BY_ID).forEach(key => delete MODULE_SOURCE_BY_ID[key]);
    modules.forEach(item => { MODULE_SOURCE_BY_ID[item.id] = item.source_url || ''; });
    if (summary) {
      const counts = modules.reduce((result, item) => { result[item.status || 'active'] = (result[item.status || 'active'] || 0) + 1; return result; }, {});
      summary.innerHTML = `<span class="badge badge-gray">${modules.length} installed</span><span class="badge badge-green">${counts.active || 0} active</span><span class="badge badge-gray">${counts.disabled || 0} disabled</span>${counts.error ? `<span class="badge badge-red">${counts.error} error</span>` : ''}`;
    }
    root.innerHTML = modules.length ? modules.map(item => {
      const id = esc(item.id);
      const caps = item.capabilities || {};
      const license = item.license || {};
      const premium = item.commercial_model === 'premium';
      const purchaseUrl = validPurchaseUrl(item.purchase_url);
      const actionButtons = [
        premium && !license.usable && purchaseUrl ? `<a class="btn-neutral btn-sm" href="${esc(purchaseUrl)}" target="_blank" rel="noopener noreferrer">Buy license</a>` : '',
        premium && !license.usable && item.product_id ? `<button class="btn-primary btn-sm" type="button" onclick="activateInstalledLicense('${id}')">Activate license</button>` : '',
        premium ? `<button class="btn-neutral btn-sm" type="button" onclick="moduleLicenseAction('${id}','refresh')">Refresh license</button><button class="btn-neutral btn-sm" type="button" onclick="moduleLicenseAction('${id}','renew')">Renew updates</button><button class="btn-neutral btn-sm" type="button" onclick="moduleLicenseAction('${id}','deactivate')">Release license for transfer</button>` : '',
        item.admin_path ? `<a class="btn-primary btn-sm" href="${esc(item.admin_path)}">Manage</a>` : '',
        caps.activate && item.status !== 'active' ? `<button class="btn-success btn-sm" type="button" onclick="runModuleAction('${id}', 'enable')">Enable</button>` : '',
        caps.deactivate && item.status === 'active' ? `<button class="btn-neutral btn-sm" type="button" onclick="runModuleAction('${id}', 'disable')">Disable</button>` : '',
        caps.update ? `<button class="btn-neutral btn-sm" type="button" onclick="runModuleAction('${id}', 'update')">Update</button>` : '',
        caps.uninstall ? `<button class="btn-danger btn-sm" type="button" onclick="runModuleAction('${id}', 'uninstall')">Uninstall</button>` : '',
        caps.uninstall ? `<button class="btn-danger btn-sm" type="button" onclick="runModuleAction('${id}', 'purge-uninstall')">Uninstall and delete data</button>` : '',
      ].join('');
      const licenseText = item.commercial_model !== 'premium' ? '' : license.state === 'updates_expired' ? 'Updates expired. This version continues to work; renew to receive new versions.' : license.usable ? 'Perpetual use · Updates until '+new Date(license.updates_until*1000).toLocaleDateString() : license.message || 'License activation required';
      return `<article class="module-card"><div class="module-card-main"><div class="module-card-title">${esc(item.name)} ${moduleStatusBadge(item.status)} <span class="module-card-id">${id}</span></div><p>${esc(item.description || 'SpawnWP module')}</p><p>${esc(licenseText)}</p><div class="module-card-meta">Version ${esc(item.version || 'unknown')}${item.core_api_scope ? ` · Core access: ${esc(item.core_api_scope)}` : ''}${item.last_error ? ` · ${esc(item.last_error)}` : ''}</div></div><div class="module-card-actions">${actionButtons || '<span class="field-help">No management actions available</span>'}</div></article>`;
    }).join('') : '<p class="field-help">No optional modules are installed. Install a signed package to get started.</p>';
    root.removeAttribute('aria-busy');
    const pending = modules.find(item => item.operation_id);
    if (pending) watchModuleOperation(pending.operation_id);
  } catch (error) {
    root.innerHTML = `<div class="inline-alert">${esc(error.message || 'Unable to load modules')}</div>`;
    root.removeAttribute('aria-busy');
  }
}

async function installMarketplaceModule(id, version, skipConfirm = false) {
  const item = MARKETPLACE_MODULES.find(entry => entry.id === id);
  if (!item) return false;
  const installed = MARKETPLACE_INSTALLED.find(entry => entry.id === id);
  const prompt = installed ? `Install ${item.name} ${item.version} as an update?` : `Install ${item.name} ${item.version}?`;
  if (!skipConfirm && !confirm(prompt)) return false;
  try {
    const response = await sensitiveFetch(`${BASE}/modules/catalog/install`, {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({id, version}),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.detail || response.statusText || 'Unable to install module');
    showToast('Module installation started');
    watchModuleOperation(payload.id);
    return true;
  } catch (error) { showToast(error.message, true); return false; }
}

function validPurchaseUrl(value) {
  try {
    const url = new URL(value || '', window.location.href);
    return url.protocol === 'https:' && !url.username && !url.password && !url.hash ? url.href : '';
  } catch (error) { return ''; }
}

async function loadMarketplace() {
  const root = document.getElementById('marketplace-list');
  if (!root) return;
  root.setAttribute('aria-busy', 'true');
  try {
    const response = await fetch(`${BASE}/modules/catalog`, {cache: 'no-store'});
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.detail || response.statusText || 'Unable to load marketplace');
    MARKETPLACE_MODULES = payload.modules || [];
    MARKETPLACE_INSTALLED = payload.installed || [];
    const summary = document.getElementById('marketplace-summary');
    if (summary) summary.innerHTML = `<span class="badge badge-gray">${MARKETPLACE_MODULES.length} available</span><span class="badge badge-green">Signed catalog</span>`;
    root.innerHTML = MARKETPLACE_MODULES.length ? MARKETPLACE_MODULES.map(item => {
      const installed = MARKETPLACE_INSTALLED.find(entry => entry.id === item.id);
      const same = installed && installed.version === item.version;
      const premium = item.commercial_model === 'premium';
      const purchaseUrl = validPurchaseUrl(item.purchase_url);
      const action = premium
        ? `${!installed && purchaseUrl ? `<a class="btn-neutral btn-sm" href="${esc(purchaseUrl)}" target="_blank" rel="noopener noreferrer">Buy license</a>` : ''}${same ? '<span class="badge badge-green">Installed</span>' : installed ? `<button class="btn-primary btn-sm" type="button" onclick="installMarketplaceModule('${esc(item.id)}','${esc(item.version)}')">Install update</button>` : `<button class="btn-primary btn-sm" type="button" onclick="activateAndInstallMarketplaceLicense('${esc(item.id)}','${esc(item.version)}')">Activate &amp; install</button>`}`
        : (same ? '<span class="badge badge-green">Installed</span>' : `<button class="btn-primary btn-sm" type="button" onclick="installMarketplaceModule('${esc(item.id)}','${esc(item.version)}')">${installed ? 'Install update' : 'Install'}</button>`);
      const tags = Array.isArray(item.tags) ? item.tags.map(tag => `<span class="module-tag">${esc(tag)}</span>`).join('') : '';
      return `<article class="module-card marketplace-card"><div class="module-card-main"><div class="module-card-title">${esc(item.name)} <span class="badge badge-gray">${premium ? 'Premium' : 'Free'}</span><span class="module-card-id">v${esc(item.version)}</span></div><p>${esc(item.description)}</p><div class="module-card-meta">Requires SpawnWP ${esc(item.min_core_version || '0.0.0')}–${esc(item.max_core_version || 'latest')}${item.core_api_scope ? ` · Core access: ${esc(item.core_api_scope)}` : ''}</div>${tags ? `<div class="module-tags">${tags}</div>` : ''}</div><div class="module-card-actions">${item.docs_url && /^https:\/\//.test(item.docs_url) ? `<a class="btn-neutral btn-sm" href="${esc(item.docs_url)}" target="_blank" rel="noopener">Docs ↗</a>` : ''}${action}</div></article>`;
    }).join('') : '<p class="field-help">No free modules are currently available.</p>';
    root.removeAttribute('aria-busy');
  } catch (error) {
    root.innerHTML = `<div class="inline-alert">${esc(error.message || 'Unable to load marketplace')}</div>`;
    root.removeAttribute('aria-busy');
  }
}

async function moduleLicenseAction(id, action, body, options = {}) {
  if (action === 'deactivate' && !confirm('Release this license for transfer? Disable the module first. Existing environments will be kept.')) return;
  try {
    const response = await sensitiveFetch(`${BASE}/module-licenses/${encodeURIComponent(id)}/${action}`, {method:'POST',headers:{'Content-Type':'application/json'},...(body ? {body:JSON.stringify(body)} : {})});
    const payload = await response.json();if(!response.ok)throw Error(payload.detail || 'License request failed');
    if(action==='renew') {const url=new URL(payload.checkout_url);if(url.protocol!=='https:')throw Error('Invalid checkout URL');window.location.assign(url.href);return;}
    showToast(options.successMessage || 'License updated');
    if (options.reload !== false) { loadModules(); loadMarketplace(); }
    return payload;
  } catch(error) {showToast(error.message,true);return null;}
}

async function activateAndInstallMarketplaceLicense(id, version) {
  const item=MARKETPLACE_MODULES.find(m=>m.id===id);if(!item)return;
  const key=prompt('After purchasing, enter the license key from your receipt. Do not paste this key into an LLM conversation.');
  if (!key || !key.trim() || !item.product_id) return;
  const activated = await moduleLicenseAction(id,'activate',{product_id:item.product_id,license_key:key.trim()}, {reload:false, successMessage:'License activated; starting installation'});
  if (!activated) return;
  await installMarketplaceModule(id, version, true);
}

function activateInstalledLicense(id) {
  const item = INSTALLED_MODULES.find(m => m.id === id);
  const productId = item && item.product_id;
  if (!productId) { showToast('This module does not declare a valid product id', true); return; }
  const key = prompt('Enter the license key from your purchase receipt. Do not paste this key into an LLM conversation.');
  if (key) moduleLicenseAction(id, 'activate', {product_id: productId, license_key: key.trim()});
}

if (document.body.dataset.page === 'modules') {
  loadModules();
  loadMarketplace();
  document.getElementById('module-install-form')?.addEventListener('submit', submitModuleInstall);
}
if (document.body.dataset.page !== 'updates') pollMetrics();
loadUpdateStatus();
loadTelemetryStatus();
setInterval(updateClock, 1000);
if (document.body.dataset.page === 'manage') setInterval(loadProjects, 30000);
if (document.body.dataset.page !== 'updates') setInterval(pollMetrics, 4000);
window.addEventListener('beforeunload', event => {
  if (!DEPLOY_ACTIVE) return;
  event.preventDefault();
  event.returnValue = '';
});

async function updateNginx(project) {
  if (blockedIfBusy()) return;
  if (!confirm(`Apply the verified Nginx image to ${project}? This briefly interrupts HTTP requests.`)) return;
  try {
    const response = await sensitiveFetch(`${BASE}/nginx-update`, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({project}),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || 'Unable to update Nginx');
    showToast('Nginx updated');
    await loadProjects();
  } catch (error) { showToast(error.message, true); }
}
