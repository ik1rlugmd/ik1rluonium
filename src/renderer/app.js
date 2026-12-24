/* ============================================================
   ik1rluonium — логика интерфейса
   ============================================================ */

const api = window.ik1rluonium;
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const NEWTAB_URL = 'ik1rluonium://newtab';
const CUSTOM_FONT_FACE_ID = 'ik1rluonium-custom-font';

const DEFAULT_TILES = [
  { id: 'yt', name: 'YouTube', url: 'https://www.youtube.com', icon: 'https://www.youtube.com/favicon.ico', builtin: true },
  { id: 'wa', name: 'WhatsApp Web', url: 'https://web.whatsapp.com', icon: 'https://web.whatsapp.com/favicon.ico', builtin: true },
  { id: 'tg', name: 'Telegram Web', url: 'https://web.telegram.org', icon: 'https://web.telegram.org/favicon.ico', builtin: true },
  { id: 'vk', name: 'VK', url: 'https://vk.com', icon: 'https://vk.com/favicon.ico', builtin: true },
  { id: 'max', name: 'MAX Web', url: 'https://web.max.ru', icon: 'https://max.ru/favicon.ico', builtin: true }
];

const DEFAULT_SIDEBAR = [
  { id: 'wa', name: 'WhatsApp', url: 'https://web.whatsapp.com' },
  { id: 'tg', name: 'Telegram', url: 'https://web.telegram.org' },
  { id: 'vk', name: 'VK', url: 'https://vk.com' }
];

const state = {
  settings: null,
  tabs: [],
  activeTabId: null,
  tabCounter: 0,
  downloads: [],
  toastTimer: null,
  promptAction: null,
  closedTabs: [],
  extensions: [],
  extensionApiPath: '',
  findQuery: '',
  findActive: false,
  permissionSites: [],
  permissionCatalog: {},
  permissionFilter: '',
  activePermissionRequest: null,
  activeDisplayRequest: null,
  switcherIndex: 0,
  switcherMatches: []
};

/* ---------- helpers ---------- */

function uid(prefix = 'id') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'
  }[c]));
}

function normalizeUrl(input) {
  const raw = String(input || '').trim();
  if (!raw) return NEWTAB_URL;
  if (raw.startsWith('ik1rluonium://')) return NEWTAB_URL;

  // search shortcuts
  const shortcuts = {
    'yt ': 'https://www.youtube.com/results?search_query=',
    'gg ': 'https://www.google.com/search?q=',
    'wiki ': 'https://ru.wikipedia.org/w/index.php?search='
  };
  for (const [prefix, base] of Object.entries(shortcuts)) {
    if (raw.toLowerCase().startsWith(prefix)) {
      return base + encodeURIComponent(raw.slice(prefix.length));
    }
  }

  try {
    const u = new URL(raw);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.href;
    return 'https://' + raw.replace(/^\/+/, '');
  } catch {
    if (raw.includes('.') && !raw.includes(' ')) {
      return 'https://' + raw;
    }
  }

  const engine = state.settings?.searchEngine || 'https://www.google.com/search?q=%s';
  return engine.replace('%s', encodeURIComponent(raw));
}

function isInternal(url) { return url === NEWTAB_URL || url.startsWith('ik1rluonium://'); }

function originOfUrl(url) {
  try {
    const u = new URL(String(url || ''));
    if (['http:', 'https:', 'file:', 'ws:', 'wss:'].includes(u.protocol)) {
      return u.origin !== 'null' ? u.origin : (u.protocol === 'file:' ? 'file://' : null);
    }
  } catch { /* ignore */ }
  return null;
}

function displayUrl(url) {
  if (isInternal(url)) return '';
  try {
    const u = new URL(url);
    return u.protocol === 'https:' ? u.host + u.pathname + u.search : url.replace(/^https?:\/\//, '');
  } catch { return url; }
}

function faviconLetter(name) {
  return String(name || '?').trim().charAt(0).toUpperCase();
}

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => el.classList.add('hidden'), 2400);
}

/* ---------- extensions ---------- */

function executeInView(webview, code) {
  return new Promise((resolve) => {
    try {
      const p = webview.executeJavaScript(code, false);
      if (p && typeof p.then === 'function') p.then(resolve).catch(() => resolve(null));
      else resolve(null);
    } catch (e) { resolve(null); }
  });
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchPattern(url, pattern) {
  try {
    if (pattern === '<all_urls>') return /^(https?|file):/.test(url);
    const m = String(pattern).match(/^([^:]+):\/\/([^/]+)(\/.*)$/);
    if (!m) return false;
    const [, scheme, hostPat, pathPat] = m;
    const u = new URL(url);
    const realScheme = u.protocol.replace(':', '');
    if (scheme !== '*' && scheme !== realScheme) return false;

    const hostRe = new RegExp('^' + escapeRegExp(hostPat).replace(/\\\*/g, '.*') + '$');
    if (!hostRe.test(u.host)) return false;

    const pathRe = new RegExp('^' + escapeRegExp(pathPat).replace(/\\\*/g, '.*') + '$');
    return pathRe.test(u.pathname + u.search);
  } catch {
    return false;
  }
}

function extensionApiBootstrap(extensionId, extensionName) {
  const clean = (v) => String(v || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, ' ');
  const id = clean(extensionId);
  const name = clean(extensionName || extensionId);
  return `
(function () {
  if (window.ik1rluoniumExt) return;
  var raw = window.ik1rluoniumExtRaw;
  if (!raw) return;
  var extId = '${id}';
  window.ik1rluoniumExt = {
    id: extId,
    name: '${name}',
    storage: {
      get: function (key) { return raw.call('storage.get', { extensionId: extId, key: key }); },
      set: function (key, value) { return raw.call('storage.set', { extensionId: extId, key: key, value: value }); },
      remove: function (key) { return raw.call('storage.remove', { extensionId: extId, key: key }); }
    },
    openTab: function (url) { return raw.call('openTab', { url: url }); },
    notify: function (text) { return raw.call('notify', { text: text }); }
  };
})();`;
}

async function applyContentScripts(tab) {
  if (!state.extensions.length || isInternal(tab.url) || tab.isPrivate || !tab.view) return;
  const webview = tab.view;

  for (const ext of state.extensions) {
    if (!ext.enabled) continue;
    const scripts = (ext.manifest?.content_scripts || []).filter(cs =>
      (cs.matches || []).some(pattern => matchPattern(tab.url, pattern))
    );
    if (!scripts.length) continue;

    for (const cs of scripts) {
      if (!state.extensionApiPath) break;
      await executeInView(webview, extensionApiBootstrap(ext.id, ext.name));

      for (const cssFile of (cs.css || [])) {
        const css = await api.readExtensionFile(ext.id, cssFile);
        if (css) { try { webview.insertCSS(css); } catch (e) { /* ignore */ } }
      }
      for (const jsFile of (cs.js || [])) {
        const code = await api.readExtensionFile(ext.id, jsFile);
        if (code) {
          await executeInView(webview, `(function(){ try { ${code}\n} catch (e) { console.error('[${ext.id}]', e); } })();\n//# sourceURL=ik-extension/${ext.id}/${jsFile}`);
        }
      }
    }
  }
}

async function handleExtensionApiMessage(webview, args) {
  const msg = args?.[0];
  if (!msg) return;
  const { id, action, payload } = msg;
  let result = null;

  try {
    if (action === 'storage.get') result = await api.extStorageGet(payload.extensionId, payload.key);
    else if (action === 'storage.set') result = await api.extStorageSet(payload.extensionId, payload.key, payload.value);
    else if (action === 'storage.remove') result = await api.extStorageRemove(payload.extensionId, payload.key);
    else if (action === 'openTab') { createTab(normalizeUrl(payload.url), { activate: false }); result = true; }
    else if (action === 'notify') { toast(String(payload.text || '')); result = true; }
  } catch (e) {
    result = null;
  }

  try { webview.send('ik-ext-api-response', { id, result }); } catch (e) { /* ignore */ }
}

async function loadExtensions() {
  state.extensions = await api.getExtensions();
  renderExtensions();
}

/* ---------- tabs ---------- */

function createTab(url = NEWTAB_URL, opts = {}) {
  const id = uid('tab');
  const isPrivate = !!opts.private;
  const partition = isPrivate ? `private-${uid('p')}` : null;

  const tab = {
    id,
    url,
    title: isPrivate ? 'инкогнито+' : 'новая вкладка',
    isPrivate,
    partition,
    canGoBack: false,
    canGoForward: false,
    loading: false,
    favicon: null,
    zoom: 0,
    muted: false,
    view: null
  };

  const webview = document.createElement('webview');
  webview.setAttribute('src', isInternal(url) ? 'about:blank' : url);
  webview.setAttribute('allowpopups', '');
  webview.setAttribute('webpreferences', 'contextIsolation=yes, spellcheck=no');
  if (state.extensionApiPath) webview.setAttribute('preload', state.extensionApiPath);
  if (isPrivate) {
    webview.setAttribute('partition', partition);
    api.registerPrivatePartition(partition);
  } else {
    webview.setAttribute('partition', 'persist:ik1rluonium-main');
  }
  webview.dataset.tabId = id;
  tab.view = webview;

  webview.addEventListener('did-start-loading', () => {
    tab.loading = true;
    if (state.activeTabId === id) renderNav();
  });
  webview.addEventListener('did-stop-loading', () => {
    tab.loading = false;
    if (state.activeTabId === id) renderNav();
  });
  webview.addEventListener('did-navigate', (e) => {
    if (isInternal(tab.url)) return;
    tab.url = e.url;
    tab.canGoBack = webview.canGoBack();
    tab.canGoForward = webview.canGoForward();
    addHistory(tab.url, tab.title);
    if (state.activeTabId === id) renderAddress();
  });
  webview.addEventListener('did-navigate-in-page', (e) => {
    if (isInternal(tab.url)) return;
    tab.url = e.url;
    if (state.activeTabId === id) renderAddress();
  });
  webview.addEventListener('page-title-updated', (e) => {
    tab.title = e.title || 'без названия';
    renderTabs();
  });
  webview.addEventListener('page-favicon-updated', (e) => {
    if (e.favicons && e.favicons[0]) {
      tab.favicon = e.favicons[0];
      renderTabs();
    }
  });
  webview.addEventListener('did-finish-load', () => {
    if (state.settings?.font?.applyToPages && state.settings?.font?.fontCss) {
      try { webview.insertCSS(state.settings.font.fontCss); } catch (e) { /* ignore */ }
    }
    const zOrigin = originOfUrl(tab.url);
    if (zOrigin && state.settings?.zoomLevels && zOrigin in state.settings.zoomLevels) {
      tab.zoom = state.settings.zoomLevels[zOrigin];
      try { webview.setZoomLevel(tab.zoom); } catch (e) { /* ignore */ }
    }
    applyContentScripts(tab);
  });
  webview.addEventListener('found-in-page', (e) => {
    if (state.activeTabId === id) {
      $('#findCount').textContent = `${e.result.activeMatchOrdinal || 0}/${e.result.matches || 0}`;
    }
  });
  webview.addEventListener('ipc-message', (e) => {
    if (e.channel === 'ik-ext-api' && !tab.isPrivate) handleExtensionApiMessage(webview, e.args);
  });
  webview.addEventListener('will-navigate', (e) => {
    tab.canGoBack = webview.canGoBack();
    tab.canGoForward = webview.canGoForward();
  });
  webview.addEventListener('new-window', (e) => {
    createTab(e.url, { private: tab.isPrivate, activate: false });
  });
  webview.addEventListener('media-started-playing', () => { /* можно добавить индикатор звука */ });

  $('#webviews').appendChild(webview);

  if (isInternal(url)) {
    webview.style.display = 'none';
  }

  state.tabs.push(tab);
  if (opts.activate !== false) activateTab(id);
  renderTabs();
  return tab;
}

function closeTab(id) {
  const idx = state.tabs.findIndex(t => t.id === id);
  if (idx === -1) return;
  const tab = state.tabs[idx];

  if (!tab.isPrivate && !isInternal(tab.url)) {
    state.closedTabs.push({ url: tab.url, title: tab.title, zoom: tab.zoom || 0 });
    if (state.closedTabs.length > 25) state.closedTabs.shift();
  }

  if (tab.isPrivate && tab.partition) {
    api.clearPrivatePartition(tab.partition);
  }

  if (tab.view && tab.view.parentNode) tab.view.parentNode.removeChild(tab.view);
  state.tabs.splice(idx, 1);

  if (state.activeTabId === id) {
    const next = state.tabs[idx] || state.tabs[idx - 1];
    if (next) activateTab(next.id);
    else {
      state.activeTabId = null;
      renderTabs();
      renderAddress();
      renderNewTab();
    }
  } else {
    renderTabs();
  }
}

function reopenClosedTab() {
  const last = state.closedTabs.pop();
  if (!last) { toast('нечего восстанавливать'); return; }
  const tab = createTab(last.url, { activate: true });
  tab.title = last.title || tab.title;
  tab.zoom = last.zoom || 0;
  if (tab.view) tab.view.setZoomLevel(tab.zoom);
  renderTabs();
}

function activateTab(id) {
  const tab = state.tabs.find(t => t.id === id);
  if (!tab) return;
  state.activeTabId = id;

  for (const t of state.tabs) {
    if (!t.view) continue;
    t.view.classList.toggle('active', t.id === id && !isInternal(t.url));
  }
  renderTabs();
  renderAddress();
  renderNewTab();
}

function activeTab() {
  return state.tabs.find(t => t.id === state.activeTabId) || null;
}

function navigateActive(input) {
  const tab = activeTab();
  if (!tab) { createTab(normalizeUrl(input)); return; }
  const url = normalizeUrl(input);
  tab.url = url;
  tab.title = isInternal(url) ? 'новая вкладка' : 'загрузка...';
  tab.favicon = null;

  if (isInternal(url)) {
    tab.view.style.display = 'none';
    tab.view.classList.remove('active');
    tab.view.setAttribute('src', 'about:blank');
  } else {
    tab.view.style.display = '';
    tab.view.classList.add('active');
    tab.view.setAttribute('src', url);
    addHistory(url, tab.title);
  }
  renderTabs();
  renderAddress();
  renderNewTab();
}

function renderTabs() {
  const container = $('#tabs');
  container.innerHTML = '';
  for (const tab of state.tabs) {
    const el = document.createElement('div');
    el.className = 'tab' + (tab.id === state.activeTabId ? ' active' : '') + (tab.isPrivate ? ' tab-private' : '');
    el.dataset.id = tab.id;
    el.title = tab.url === NEWTAB_URL ? 'новая вкладка' : tab.url;

    const iconHtml = tab.favicon
      ? `<img src="${escapeHtml(tab.favicon)}" alt="" />`
      : (tab.isPrivate
        ? `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M12 4c2.5 0 4 2 4 4 0 .7-.2 1.4-.5 2h3l-1 3H6.5l-1-3h3c-.3-.6-.5-1.3-.5-2 0-2 1.5-4 4-4Z"/><path d="M4 16h16"/></svg>`
        : `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="12" r="8"/><ellipse cx="12" cy="12" rx="3.2" ry="8"/><path d="M4.5 12h15"/></svg>`);

    el.innerHTML = `
      <span class="tab-icon">${iconHtml}</span>
      <span class="tab-title">${escapeHtml(tab.title || 'новая вкладка')}</span>
      <button class="tab-close" title="закрыть">
        <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M6 6l12 12M18 6 6 18"/></svg>
      </button>
    `;

    el.addEventListener('mousedown', (e) => {
      if (e.button === 1) { e.preventDefault(); closeTab(tab.id); }
    });
    el.addEventListener('click', (e) => {
      if (e.target.closest('.tab-close')) { closeTab(tab.id); return; }
      activateTab(tab.id);
    });
    container.appendChild(el);
  }
  const activeEl = $('.tab.active', container);
  if (activeEl) activeEl.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
}

function renderAddress() {
  const tab = activeTab();
  const input = $('#addressInput');
  const sec = $('#securityIndicator');
  const bookmarkBtn = $('#btnBookmark');

  if (!tab) { input.value = ''; sec.className = 'security-indicator'; bookmarkBtn.classList.remove('active'); $('#btnSitePermissions').classList.add('hidden'); return; }
  input.value = isInternal(tab.url) ? '' : displayUrl(tab.url);

  sec.className = 'security-indicator';
  if (!isInternal(tab.url)) {
    if (tab.url.startsWith('https://')) sec.classList.add('secure');
    else sec.classList.add('insecure');
  }
  const isBookmarked = (state.settings.bookmarks || []).some(b => b.url === tab.url);
  bookmarkBtn.classList.toggle('active', isBookmarked);

  $('#privateBadge').classList.toggle('hidden', !tab.isPrivate);
  updateSitePermissionIndicator(tab.url);
  $('#btnBack').disabled = !tab || !tab.canGoBack;
  $('#btnForward').disabled = !tab || !tab.canGoForward;
  renderNav();
}

function renderNav() {
  const tab = activeTab();
  $('#btnBack').disabled = !tab?.canGoBack;
  $('#btnForward').disabled = !tab?.canGoForward;
  $('#btnReload').disabled = !tab || isInternal(tab.url);
}

/* ---------- new tab ---------- */

function renderNewTab() {
  const tab = activeTab();
  const show = !tab || isInternal(tab.url);
  $('#newtab').classList.toggle('hidden', !show);
  if (show) renderTiles();
}

function renderTiles() {
  const wrap = $('#tiles');
  wrap.innerHTML = '';
  const tiles = state.settings.startTiles || [];
  if (!tiles.length) {
    wrap.innerHTML = '<div class="empty-note" style="grid-column:1/-1">нет плиток. добавь свою кнопкой выше.</div>';
    return;
  }

  for (const tile of tiles) {
    const el = document.createElement('button');
    el.className = 'tile';
    el.title = tile.url;
    const icon = tile.icon
      ? `<img src="${escapeHtml(tile.icon)}" alt="" onerror="this.style.display='none'" />`
      : escapeHtml(faviconLetter(tile.name));

    el.innerHTML = `
      <button class="tile-remove" title="убрать">×</button>
      <span class="tile-icon">${icon}</span>
      <span class="tile-name">${escapeHtml(tile.name)}</span>
    `;

    $('.tile-remove', el).addEventListener('click', (e) => {
      e.stopPropagation();
      removeTile(tile.id);
    });
    el.addEventListener('click', () => navigateActive(tile.url));
    wrap.appendChild(el);
  }
}

function removeTile(id) {
  state.settings.startTiles = (state.settings.startTiles || []).filter(t => t.id !== id);
  saveSettings();
  renderTiles();
  renderTilesEditor();
  toast('сайт убран');
}

/* ---------- sidebar ---------- */

function renderSidebar() {
  const wrap = $('#sidebarItems');
  wrap.innerHTML = '';
  for (const item of state.settings.pinnedSidebar || []) {
    const el = document.createElement('button');
    el.className = 'sidebar-item';
    el.title = item.url;
    let iconUrl = item.icon || '';
    if (!iconUrl) {
      try { iconUrl = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(new URL(item.url).hostname)}&sz=32`; }
      catch { iconUrl = ''; }
    }
    const icon = iconUrl
      ? `<img src="${escapeHtml(iconUrl)}" alt="" onerror="this.style.display='none'" />`
      : escapeHtml(faviconLetter(item.name));

    el.innerHTML = `
      <span class="tile-icon" style="width:20px;height:20px;border-radius:6px;font-size:10px;">${icon}</span>
      <span class="sidebar-item-name">${escapeHtml(item.name)}</span>
      <button class="sidebar-item-remove" title="убрать">×</button>
    `;
    $('.sidebar-item-remove', el).addEventListener('click', (e) => {
      e.stopPropagation();
      state.settings.pinnedSidebar = (state.settings.pinnedSidebar || []).filter(x => x.id !== item.id);
      saveSettings();
      renderSidebar();
      toast('сайт убран из панели');
    });
    el.addEventListener('click', () => navigateActive(item.url));
    wrap.appendChild(el);
  }

  const sidebar = $('#sidebar');
  sidebar.classList.toggle('collapsed', !state.settings.general?.showSidebar);
}

function renderBookmarks() {
  const bar = $('#bookmarksBar');
  bar.classList.toggle('hidden', !state.settings.general?.showBookmarksBar);
  const wrap = $('#bookmarksList');
  wrap.innerHTML = '';
  const bookmarks = state.settings.bookmarks || [];
  if (!bookmarks.length) {
    wrap.innerHTML = '<span style="color:var(--muted)">пусто — добавь вкладку кнопкой ★</span>';
    return;
  }
  for (const b of bookmarks.slice(0, 40)) {
    const chip = document.createElement('button');
    chip.className = 'bookmark-chip';
    chip.title = b.url;
    chip.innerHTML = `<span>${escapeHtml(b.title || b.url)}</span>`;
    chip.addEventListener('click', () => navigateActive(b.url));
    wrap.appendChild(chip);
  }
}

function renderHistory() {
  const wrap = $('#historyList');
  const history = state.settings.history || [];
  if (!history.length) {
    wrap.innerHTML = '<div class="empty-note">история пуста</div>';
    return;
  }
  wrap.innerHTML = history.slice(0, 120).map((h, i) => `
    <button class="history-item" data-index="${i}">
      <div class="history-title">${escapeHtml(h.title || h.url)}</div>
      <div class="history-url">${escapeHtml(displayUrl(h.url))}</div>
    </button>
  `).join('');
  $$('.history-item', wrap).forEach(btn => {
    btn.addEventListener('click', () => {
      const item = history[+btn.dataset.index];
      if (item) { navigateActive(item.url); $('#historyPanel').classList.add('hidden'); }
    });
  });
}

/* ---------- bookmarks / history ---------- */

function addHistory(url, title) {
  if (isInternal(url)) return;
  state.settings.history = state.settings.history || [];
  const last = state.settings.history[0];
  if (last?.url === url) return;
  state.settings.history.unshift({ url, title: title || url, time: Date.now() });
  state.settings.history = state.settings.history.slice(0, 300);
  saveSettings();
}

function toggleBookmark() {
  const tab = activeTab();
  if (!tab || isInternal(tab.url)) return;
  const list = state.settings.bookmarks || [];
  const idx = list.findIndex(b => b.url === tab.url);
  if (idx >= 0) {
    list.splice(idx, 1);
    toast('удалено из закладок');
  } else {
    list.unshift({ url: tab.url, title: tab.title || tab.url, time: Date.now() });
    toast('добавлено в закладки');
  }
  state.settings.bookmarks = list;
  saveSettings();
  renderAddress();
  renderBookmarks();
}

/* ---------- settings ---------- */

function themeToCss(theme) {
  const root = document.documentElement;
  root.style.setProperty('--bg', theme.bg);
  root.style.setProperty('--bg2', theme.bg2 || theme.bg);
  root.style.setProperty('--bg3', theme.bg3 || theme.bg2 || theme.bg);
  root.style.setProperty('--surface', theme.surface);
  root.style.setProperty('--surface2', theme.surface2 || theme.surface);
  root.style.setProperty('--border', theme.border);
  root.style.setProperty('--text', theme.text);
  root.style.setProperty('--muted', theme.textMuted || theme.muted || '#a2a2b3');
  root.style.setProperty('--accent', theme.accent);
  root.style.setProperty('--accent2', theme.accent2 || theme.accent);
  root.style.setProperty('--danger', theme.danger || '#ef4444');
  root.style.setProperty('--radius', `${theme.radius ?? 12}px`);
  root.style.setProperty('--radius-sm', `${Math.max(4, (theme.radius ?? 12) - 4)}px`);
  root.style.setProperty('--ui-scale', String((theme.uiScale || 100) / 100));
  root.setAttribute('data-density', theme.density || 'comfortable');
  document.body.style.setProperty('--font-size', `${state.settings?.font?.size || 14}px`);

  const nt = $('#newtab');
  nt.classList.remove('bg-solid', 'bg-image');
  if (theme.newTabBackground === 'solid') nt.classList.add('bg-solid');
  else if (theme.newTabBackground === 'image') {
    nt.classList.add('bg-image');
    nt.style.backgroundImage = theme.newTabImage ? `url("${theme.newTabImage.replace(/"/g, '%22')}")` : '';
  } else {
    nt.style.backgroundImage = '';
  }

  let custom = $('#ik1rluonium-custom-css');
  if (!custom) { custom = document.createElement('style'); custom.id = 'ik1rluonium-custom-css'; document.head.appendChild(custom); }
  custom.textContent = theme.customCss || '';
}

async function applyFont() {
  const font = state.settings?.font || {};
  const family = font.family || 'Inter';
  document.documentElement.style.setProperty('--font-ui', `"${family}", 'Segoe UI', system-ui, sans-serif`);
  document.documentElement.style.setProperty('--font-size', `${font.size || 14}px`);

  let css = '';
  if (font.source === 'custom' && font.filePath) {
    const fontData = await api.getFontDataUrl(font.filePath);
    if (fontData?.url) {
      const name = (font.customName || 'Ik1rluoniumCustom').replace(/[^a-zA-Z0-9]/g, '');
      let style = document.getElementById(CUSTOM_FONT_FACE_ID);
      if (!style) { style = document.createElement('style'); style.id = CUSTOM_FONT_FACE_ID; document.head.appendChild(style); }
      style.textContent = `@font-face { font-family: '${name}'; src: url('${fontData.url}') format('${fontData.format || 'truetype'}'); font-display: swap; }`;
      document.documentElement.style.setProperty('--font-ui', `'${name}', 'Segoe UI', system-ui, sans-serif`);
      css = `* { font-family: '${name}', sans-serif !important; }`;
    }
  } else {
    const style = document.getElementById(CUSTOM_FONT_FACE_ID);
    if (style) style.textContent = '';
  }

  if (font.applyToPages) {
    state.settings.font.fontCss = css || `* { font-family: '${family}', sans-serif !important; }`;
    for (const t of state.tabs) {
      if (t.view && !isInternal(t.url)) {
        try { t.view.insertCSS(state.settings.font.fontCss); } catch (e) { /* ignore */ }
      }
    }
  } else {
    state.settings.font.fontCss = '';
  }
}

function saveSettings() {
  api.saveSettings(state.settings);
  themeToCss(state.settings.theme);
  applyFont();
}

function fillSettingsUi() {
  const s = state.settings;
  const t = s.theme;

  const colorPairs = [
    ['#setAccent', '#setAccentVal', t.accent],
    ['#setBg', '#setBgVal', t.bg],
    ['#setSurface', '#setSurfaceVal', t.surface],
    ['#setText', '#setTextVal', t.text]
  ];
  for (const [inputSel, valSel, value] of colorPairs) {
    $(inputSel).value = value;
    $(valSel).textContent = value;
  }

  $('#setRadius').value = t.radius ?? 12;
  $('#setRadiusVal').textContent = `${t.radius ?? 12}px`;
  $('#setScale').value = t.uiScale || 100;
  $('#setScaleVal').textContent = `${t.uiScale || 100}%`;
  $('#setDensity').value = t.density || 'comfortable';
  $('#setNewtabBg').value = t.newTabBackground || 'gradient';
  $('#setCustomCss').value = t.customCss || '';
  $('#rowNewtabImage').style.display = t.newTabBackground === 'image' ? '' : 'none';

  $('#setFontFamily').value = s.font.source === 'custom' ? '__custom__' : (s.font.family || 'Inter');
  $('#setFontSize').value = s.font.size || 14;
  $('#setFontSizeVal').textContent = `${s.font.size || 14}px`;
  $('#setFontApplyPages').checked = !!s.font.applyToPages;
  $('#customFontName').textContent = s.font.customName || 'не загружен';
  $('#customFontStatus').textContent = s.font.filePath ? 'файл загружен ✓' : '—';
  $('#fontPreviewText').style.fontFamily = document.documentElement.style.getPropertyValue('--font-ui');

  $('#setShowSidebar').checked = !!s.general.showSidebar;
  $('#setShowBookmarksBar').checked = !!s.general.showBookmarksBar;
  $('#setAdblock').checked = !!s.privacy.adblock;
  $('#setThirdPartyCookies').checked = !!s.privacy.blockThirdPartyCookies;
  $('#setHttpsOnly').checked = !!s.privacy.httpsOnly;
  $('#setDoh').checked = !!s.privacy.doh;
  $('#setDohProvider').value = s.privacy.dohProvider || 'https://cloudflare-dns.com/dns-query';
  $('#setWebrtcBlock').checked = !!s.privacy.webrtcBlock;
  $('#setDnt').checked = !!s.privacy.sendDNT;
  $('#setClearOnExit').checked = !!s.privacy.clearOnExit;
  $('#setPrivatePermissions').value = s.privacy.privatePermissions || 'ask';
  $('#setSearchEngine').value = s.searchEngine || 'https://www.google.com/search?q=%s';

  renderTilesEditor();
  renderBookmarks();
  renderExtensions();
}

function renderTilesEditor() {
  const wrap = $('#tilesEditorList');
  wrap.innerHTML = '';
  for (const tile of state.settings.startTiles || []) {
    const row = document.createElement('div');
    row.className = 'tile-edit-row';
    const icon = tile.icon
      ? `<img src="${escapeHtml(tile.icon)}" alt="" onerror="this.style.display='none'" />`
      : escapeHtml(faviconLetter(tile.name));
    row.innerHTML = `
      <span class="tile-edit-icon">${icon}</span>
      <div class="tile-edit-info">
        <div class="tile-edit-name">${escapeHtml(tile.name)}</div>
        <div class="tile-edit-url">${escapeHtml(tile.url)}</div>
      </div>
      <button class="tile-delete" title="удалить">×</button>
    `;
    $('.tile-delete', row).addEventListener('click', () => removeTile(tile.id));
    wrap.appendChild(row);
  }
}

function renderExtensions() {
  const wrap = $('#extensionsList');
  if (!wrap) return;
  wrap.innerHTML = '';

  if (!state.extensions.length) {
    wrap.innerHTML = '<div class="empty-note">расширений нет. установи папку с manifest.json.</div>';
    return;
  }

  for (const ext of state.extensions) {
    const card = document.createElement('div');
    card.className = 'extension-card';
    card.innerHTML = `
      <div class="extension-icon">${escapeHtml(faviconLetter(ext.name))}</div>
      <div class="extension-info">
        <div class="extension-name">${escapeHtml(ext.name)} <span style="color:var(--muted);font-weight:400">v${escapeHtml(ext.version)}</span></div>
        <div class="extension-meta">id: ${escapeHtml(ext.id)}</div>
        <div class="extension-desc">${escapeHtml(ext.description || 'без описания')}</div>
      </div>
      <div class="extension-actions">
        <label class="switch" title="включить/выключить">
          <input type="checkbox" class="ext-toggle" ${ext.enabled ? 'checked' : ''} />
          <span class="slider"></span>
        </label>
        <button class="btn small secondary ext-remove" title="удалить расширение">удалить</button>
      </div>
    `;

    $('.ext-toggle', card).addEventListener('change', async (e) => {
      state.extensions = await api.toggleExtension(ext.id, e.target.checked);
      renderExtensions();
      toast(e.target.checked ? `${ext.name}: включено` : `${ext.name}: выключено`);
    });
    $('.ext-remove', card).addEventListener('click', async () => {
      if (await api.removeExtension(ext.id)) {
        await loadExtensions();
        toast('расширение удалено');
      }
    });

    wrap.appendChild(card);
  }
}

/* ---------- prompt ---------- */

function showPrompt(title, onOk) {
  $('#promptTitle').textContent = title;
  $('#promptName').value = '';
  $('#promptUrl').value = '';
  state.promptAction = onOk;
  $('#promptModal').classList.remove('hidden');
  setTimeout(() => $('#promptName').focus(), 50);
}

function closePrompt() {
  $('#promptModal').classList.add('hidden');
  state.promptAction = null;
}

/* ---------- permissions ---------- */

const PERMISSION_PRIORITY = [
  'camera', 'microphone', 'geolocation', 'notifications', 'clipboard-read',
  'display-capture', 'idle-detection', 'midi', 'midiSysex', 'fileSystem',
  'serial', 'usb', 'hid', 'storage-access', 'openExternal', 'window-management',
  'speaker-selection', 'keyboardLock', 'mediaKeySystem', 'local-fonts',
  'sensors', 'screen-wake-lock', 'system-wake-lock', 'nfc',
  'persistent-storage', 'background-sync', 'background-fetch',
  'periodic-background-sync', 'payment-handler', 'captured-surface-control',
  'web-printing', 'smart-card', 'vr', 'ar', 'accessibility-events', 'unknown'
];

async function loadPermissions() {
  try {
    const res = await api.getPermissions();
    state.permissionSites = res?.sites || [];
    state.permissionCatalog = res?.catalog || {};
    renderPermissions();
    updateSitePermissionIndicator(activeTab()?.url);
  } catch (e) {
    console.error('permissions load failed', e);
  }
}

function updateSitePermissionIndicator(url) {
  const btn = $('#btnSitePermissions');
  const origin = originOfUrl(url);
  const site = origin ? state.permissionSites.find(s => s.origin === origin) : null;
  const has = !!site && Object.keys(site.permissions || {}).length > 0;
  btn.classList.toggle('hidden', !has);
  btn.classList.toggle('has-decisions', has);
  if (has) {
    const allowed = Object.values(site.permissions).filter(v => v === 'allow').length;
    btn.title = `разрешения сайта ${origin} (разрешено: ${allowed})`;
  }
}

function renderPermissions() {
  const wrap = $('#permissionsList');
  const filter = state.permissionFilter.trim().toLowerCase();
  const sites = state.permissionSites.filter(s => !filter || s.origin.toLowerCase().includes(filter));
  if (!sites.length) {
    wrap.innerHTML = `<div class="permission-empty">${filter ? 'сайты не найдены' : 'разрешений пока нет. они появятся при первом запросе сайта или после добавления сайта вручную.'}</div>`;
    return;
  }

  wrap.innerHTML = sites.map(site => {
    const entries = site.permissions || {};
    const keys = PERMISSION_PRIORITY.filter(k => k in entries || [
      'camera', 'microphone', 'geolocation', 'notifications', 'clipboard-read', 'display-capture'
    ].includes(k));
    for (const k of Object.keys(entries)) if (!keys.includes(k)) keys.push(k);
    const selects = keys.map(key => {
      const label = state.permissionCatalog[key]?.label || key;
      const status = entries[key] || 'ask';
      return `
        <label class="permission-item">
          <span>${escapeHtml(label)}</span>
          <select data-perm="${escapeHtml(key)}" data-status="${escapeHtml(status)}">
            <option value="ask" ${status === 'ask' ? 'selected' : ''}>спрашивать</option>
            <option value="allow" ${status === 'allow' ? 'selected' : ''}>разрешить</option>
            <option value="deny" ${status === 'deny' ? 'selected' : ''}>запретить</option>
          </select>
        </label>`;
    }).join('');
    return `
      <div class="permission-site" data-origin="${escapeHtml(site.origin)}">
        <div class="permission-site-head">
          <span class="permission-site-name" title="${escapeHtml(site.origin)}">${escapeHtml(site.origin)}</span>
          <button class="btn small danger permission-site-delete">удалить сайт</button>
        </div>
        <div class="permission-grid">${selects}</div>
      </div>`;
  }).join('');

  $$('.permission-site', wrap).forEach(card => {
    const origin = card.dataset.origin;
    $$('.permission-item select', card).forEach(sel => {
      sel.addEventListener('change', async (e) => {
        const status = e.target.value;
        await api.setPermission(origin, sel.dataset.perm, status);
        sel.dataset.status = status;
        await loadPermissions();
        toast('разрешение обновлено');
      });
    });
    $('.permission-site-delete', card).addEventListener('click', async () => {
      await api.removePermissionOrigin(origin);
      await loadPermissions();
      toast('сайт удалён из списка');
    });
  });
}

function showAddPermissionSitePrompt() {
  showPrompt('добавить сайт для разрешений', async (_name, url) => {
    const origin = await api.addPermissionOrigin(url);
    if (!origin) { toast('не удалось определить адрес сайта'); return; }
    state.permissionFilter = '';
    $('#permissionSearch').value = '';
    await loadPermissions();
    toast('сайт добавлен');
  });
}

function openPermissionRequest(req) {
  state.activePermissionRequest = req;
  $('#permissionTitle').textContent = req.title || 'запрос доступа';
  $('#permissionOrigin').textContent = req.origin || '';
  const labels = (req.items || []).map(it =>
    `<li><strong>${escapeHtml(it.label)}</strong><small>${escapeHtml(it.desc || '')}</small></li>`
  ).join('');
  $('#permissionItems').innerHTML = labels;
  $('#permissionText').innerHTML = `сайт <strong>${escapeHtml(req.origin)}</strong> запрашивает доступ к: ${(req.items || []).map(it => escapeHtml(it.label)).join(', ')}`;
  $('#permissionPrivateNote').classList.toggle('hidden', !req.isPrivate);
  $('#btnPermAllowAlways').classList.toggle('hidden', !!req.isPrivate);
  $('#btnPermDenyAlways').classList.toggle('hidden', !!req.isPrivate);
  $('#permissionModal').classList.remove('hidden');
}

function closePermissionRequest(choice = 'deny') {
  const req = state.activePermissionRequest;
  state.activePermissionRequest = null;
  $('#permissionModal').classList.add('hidden');
  if (req) api.permissionChoice(req.id, choice).then(loadPermissions).catch(() => {});
}

function openDisplaySourceRequest(req) {
  state.activeDisplayRequest = req;
  $('#displayOrigin').textContent = req.origin || '';
  $('#displaySources').innerHTML = (req.sources || []).map((s, i) => `
    <button class="display-source-item" data-index="${i}">
      ${s.thumbnail ? `<img src="${s.thumbnail}" alt="" />` : ''}
      <span class="display-source-name">${escapeHtml(s.name || 'источник ' + (i + 1))}</span>
    </button>
  `).join('');
  $$('.display-source-item', $('#displaySources')).forEach(btn => {
    btn.addEventListener('click', () => {
      const id = state.activeDisplayRequest?.id;
      state.activeDisplayRequest = null;
      $('#displayModal').classList.add('hidden');
      if (id) api.displaySourceChoice(id, +btn.dataset.index);
    });
  });
  $('#displayModal').classList.remove('hidden');
}

function closeDisplaySourceRequest() {
  const id = state.activeDisplayRequest?.id;
  state.activeDisplayRequest = null;
  $('#displayModal').classList.add('hidden');
  if (id) api.displaySourceChoice(id, null);
}

/* ---------- downloads ---------- */

function initDownloads() {
  api.onDownloadsUpdate((list) => {
    state.downloads = list || [];
    if (!$('#downloadsPanel').classList.contains('hidden')) renderDownloads();
  });
  api.getDownloads().then((list) => {
    state.downloads = list || [];
    renderDownloads();
  });
}

/* ---------- events ---------- */

/* ----------

 chrome-подобные команды ---------- */

function switchTabByIndex(index) {
  if (!state.tabs.length) return;
  const len = state.tabs.length;
  const i = ((index % len) + len) % len;
  activateTab(state.tabs[i].id);
}

function cycleTab(delta) {
  if (!state.tabs.length) return;
  const idx = state.tabs.findIndex(t => t.id === state.activeTabId);
  switchTabByIndex(idx + delta);
}

function closeFindBar() {
  const t = activeTab();
  if (t?.view && state.findActive) {
    try { t.view.stopFindInPage('clearSelection'); } catch (e) { /* ignore */ }
  }
  state.findActive = false;
  state.findQuery = '';
  $('#findBar').classList.add('hidden');
}

function openSettings(section = 'appearance') {
  fillSettingsUi();
  $('#settingsModal').classList.remove('hidden');
  const nav = $(`.settings-nav-item[data-section="${section}"]`);
  if (nav) nav.click();
}

function openFindBar() {
  const t = activeTab();
  if (!t || isInternal(t.url)) { toast('нечего искать на этой вкладке'); return; }
  state.findActive = true;
  $('#findBar').classList.remove('hidden');
  const input = $('#findInput');
  input.focus();
  input.select();
}

function runFind(forward = true) {
  const t = activeTab();
  const query = $('#findInput').value.trim();
  state.findQuery = query;
  if (!t?.view || !query) { $('#findCount').textContent = ''; return; }
  try {
    t.view.findInPage(query, { forward, matchCase: false });
    // результат приходит асинхронно; пока показываем просто счётчик-заглушку
    $('#findCount').textContent = 'поиск';
  } catch (e) {
    $('#findCount').textContent = '';
  }
}

function setActiveZoom(delta) {
  const t = activeTab();
  if (!t?.view || isInternal(t.url)) return;
  if (delta === 0) t.zoom = 0;
  else t.zoom = Math.max(-6, Math.min(6, (t.zoom || 0) + delta));
  try { t.view.setZoomLevel(t.zoom); } catch (e) { /* ignore */ }
  const origin = originOfUrl(t.url);
  if (origin) {
    state.settings.zoomLevels = state.settings.zoomLevels || {};
    if (t.zoom) state.settings.zoomLevels[origin] = t.zoom;
    else delete state.settings.zoomLevels[origin];
    saveSettings();
  }
  toast(delta === 0 ? 'масштаб 100%' : `масштаб: ${t.zoom > 0 ? '+' : ''}${t.zoom}`);
}

function toggleMuteActive() {
  const t = activeTab();
  if (!t?.view) return;
  t.muted = !t.muted;
  try { t.view.setAudioMuted(t.muted); } catch (e) { /* ignore */ }
  toast(t.muted ? 'вкладка заглушена' : 'звук включён');
}

function toggleBookmarksBar() {
  state.settings.general.showBookmarksBar = !state.settings.general.showBookmarksBar;
  saveSettings();
  renderBookmarks();
  toast(state.settings.general.showBookmarksBar ? 'панель закладок включена' : 'панель закладок выключена');
}

function toggleHistoryPanel() {
  $('#downloadsPanel').classList.add('hidden');
  const panel = $('#historyPanel');
  panel.classList.toggle('hidden');
  if (!panel.classList.contains('hidden')) renderHistory();
}

function toggleDownloadsPanel() {
  $('#historyPanel').classList.add('hidden');
  const panel = $('#downloadsPanel');
  panel.classList.toggle('hidden');
  if (!panel.classList.contains('hidden')) renderDownloads();
}

function hardReloadActive() {
  const t = activeTab();
  if (t && !isInternal(t.url)) t.view.reloadIgnoringCache();
}

function stopLoadingActive() {
  const t = activeTab();
  if (t?.loading) { try { t.view.stop(); } catch (e) { /* ignore */ } }
}

function viewSourceActive() {
  const t = activeTab();
  if (!t || isInternal(t.url)) return;
  createTab(`view-source:${t.url}`, { activate: true });
}

function devToolsActive() {
  const t = activeTab();
  if (!t?.view || isInternal(t.url)) return;
  try { t.view.openDevTools(); } catch (e) { toast('devtools недоступны'); }
}

function printActive() {
  const t = activeTab();
  if (!t?.view || isInternal(t.url)) return;
  try { t.view.print({ printBackground: true }); } catch (e) { toast('печать недоступна'); }
}

function captureActiveScreenshot() {
  const t = activeTab();
  if (!t?.view || isInternal(t.url)) { toast('нечего снимать на этой вкладке'); return; }
  let wcId;
  try { wcId = t.view.getWebContentsId(); } catch { toast('снимок недоступен'); return; }
  api.captureScreenshot(wcId).then(res => {
    if (res?.error) toast(res.error);
    else if (!res?.canceled) toast('снимок сохранён');
  }).catch(() => toast('ошибка снимка'));
}

function openTabSwitcher() {
  if (!state.tabs.length) return;
  $('#tabSwitcherInput').value = '';
  state.switcherIndex = 0;
  renderTabSwitcher();
  $('#tabSwitcherModal').classList.remove('hidden');
  setTimeout(() => $('#tabSwitcherInput').focus(), 30);
}

function closeTabSwitcher() {
  $('#tabSwitcherModal').classList.add('hidden');
}

function renderTabSwitcher() {
  const q = $('#tabSwitcherInput').value.trim().toLowerCase();
  state.switcherMatches = state.tabs.filter(t =>
    !q || (t.title || '').toLowerCase().includes(q) || (t.url || '').toLowerCase().includes(q)
  );
  if (state.switcherIndex >= state.switcherMatches.length) state.switcherIndex = 0;
  $('#tabSwitcherList').innerHTML = state.switcherMatches.length
    ? state.switcherMatches.map((t, i) => `
      <button class="switcher-item ${i === state.switcherIndex ? 'selected' : ''} ${t.id === state.activeTabId ? 'active' : ''}" data-index="${i}">
        <div class="switcher-item-text">
          <span class="switcher-title">${escapeHtml(t.title || 'без названия')}</span>
          <span class="switcher-url">${escapeHtml(t.url || '')}</span>
        </div>
        ${t.isPrivate ? '<span class="switcher-badge">инкогнито+</span>' : ''}
      </button>`).join('')
    : '<div class="permission-empty">вкладки не найдены</div>';
  $$('.switcher-item', $('#tabSwitcherList')).forEach(btn => {
    btn.addEventListener('click', () => chooseTabSwitcher(+btn.dataset.index));
  });
}

function chooseTabSwitcher(index) {
  const t = state.switcherMatches[index];
  closeTabSwitcher();
  if (t) activateTab(t.id);
}

function bindEvents() {
  // window controls
  $('#btnMin').addEventListener('click', () => api.minimize());
  $('#btnMax').addEventListener('click', () => api.maximize());
  $('#btnClose').addEventListener('click', () => api.close());

  // tabs
  $('#btnNewTab').addEventListener('click', () => createTab(NEWTAB_URL));
  $('#btnIncognito').addEventListener('click', () => createTab(NEWTAB_URL, { private: true }));

  // nav
  $('#btnBack').addEventListener('click', () => {
    const t = activeTab(); if (t?.view?.canGoBack()) t.view.goBack();
  });
  $('#btnForward').addEventListener('click', () => {
    const t = activeTab(); if (t?.view?.canGoForward()) t.view.goForward();
  });
  $('#btnReload').addEventListener('click', () => {
    const t = activeTab(); if (t && !isInternal(t.url)) t.view.reload();
  });
  $('#btnHome').addEventListener('click', () => navigateActive(state.settings.homeUrl || NEWTAB_URL));
  $('#btnSidebar').addEventListener('click', () => {
    state.settings.general.showSidebar = !state.settings.general.showSidebar;
    saveSettings();
    renderSidebar();
  });
  $('#btnBookmark').addEventListener('click', toggleBookmark);

  // find bar
  $('#findInput').addEventListener('input', () => runFind(true));
  $('#findInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); runFind(!e.shiftKey); }
  });
  $('#btnFindPrev').addEventListener('click', () => runFind(false));
  $('#btnFindNext').addEventListener('click', () => runFind(true));
  $('#btnFindClose').addEventListener('click', closeFindBar);

  // panels
  $('#btnCloseHistory').addEventListener('click', () => $('#historyPanel').classList.add('hidden'));

  // extensions
  $('#btnInstallExtension').addEventListener('click', async () => {
    const id = await api.installExtension();
    if (!id) return;
    await loadExtensions();
    toast('расширение установлено');
  });
  $('#btnOpenExtensionsFolder').addEventListener('click', () => api.openExtensionsFolder());

  // tab switcher
  $('#tabSwitcherInput').addEventListener('input', () => { state.switcherIndex = 0; renderTabSwitcher(); });
  $('#tabSwitcherInput').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (state.switcherMatches.length) state.switcherIndex = (state.switcherIndex + 1) % state.switcherMatches.length;
      renderTabSwitcher();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (state.switcherMatches.length) state.switcherIndex = (state.switcherIndex - 1 + state.switcherMatches.length) % state.switcherMatches.length;
      renderTabSwitcher();
    } else if (e.key === 'Enter') {
      e.preventDefault(); chooseTabSwitcher(state.switcherIndex);
    }
  });
  $('#tabSwitcherModal').addEventListener('click', (e) => { if (e.target === $('#tabSwitcherModal')) closeTabSwitcher(); });

  $('#privateBadge').addEventListener('click', () => {
    const privateTabs = state.tabs.filter(t => t.isPrivate);
    if (!privateTabs.length) return;
    for (const t of privateTabs) closeTab(t.id);
    toast('паника: приватные вкладки закрыты и очищены');
  });
  $('#btnSitePermissions').addEventListener('click', () => {
    const origin = originOfUrl(activeTab()?.url) || '';
    state.permissionFilter = origin;
    $('#permissionSearch').value = origin;
    openSettings('permissions');
    renderPermissions();
  });
  $('#btnSettings').addEventListener('click', () => openSettings('appearance'));
  $('#btnCloseSettings').addEventListener('click', () => $('#settingsModal').classList.add('hidden'));
  $('#settingsModal').addEventListener('click', (e) => {
    if (e.target === $('#settingsModal')) $('#settingsModal').classList.add('hidden');
  });

  // address
  const addr = $('#addressInput');
  addr.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      navigateActive(addr.value);
      addr.blur();
    } else if (e.key === 'Escape') {
      renderAddress();
      addr.blur();
    }
  });
  addr.addEventListener('focus', () => addr.select());

  // new tab search
  const ntSearch = $('#newtabSearchInput');
  ntSearch.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { navigateActive(ntSearch.value); ntSearch.value = ''; }
  });

  // add tile buttons
  $('#btnAddTile').addEventListener('click', () => showAddTilePrompt());
  $('#btnAddTileSettings').addEventListener('click', () => showAddTilePrompt());
  $('#btnResetTiles').addEventListener('click', () => {
    state.settings.startTiles = JSON.parse(JSON.stringify(DEFAULT_TILES));
    saveSettings(); renderTiles(); renderTilesEditor(); toast('дефолтные сайты возвращены');
  });

  // sidebar add
  $('#btnAddSidebar').addEventListener('click', () => {
    showPrompt('добавить сайт в панель', (name, url) => {
      let domain = url;
      try { domain = new URL(normalizeUrl(url)).hostname; } catch { /* ignore */ }
      state.settings.pinnedSidebar = state.settings.pinnedSidebar || [];
      state.settings.pinnedSidebar.push({ id: uid('side'), name, url: normalizeUrl(url), icon: `https://www.google.com/s2/favicons?domain=${domain}&sz=32` });
      saveSettings(); renderSidebar(); toast('добавлено в панель');
    });
  });

  // downloads panel
  $('#btnDownloads').addEventListener('click', toggleDownloadsPanel);
  $('#btnCloseDownloads').addEventListener('click', () => $('#downloadsPanel').classList.add('hidden'));

  // prompt
  $('#btnClosePrompt').addEventListener('click', closePrompt);
  $('#btnPromptCancel').addEventListener('click', closePrompt);
  $('#btnPromptOk').addEventListener('click', () => {
    const name = $('#promptName').value.trim();
    const url = $('#promptUrl').value.trim();
    if (!name || !url) { toast('заполни название и адрес'); return; }
    if (state.promptAction) state.promptAction(name, url);
    closePrompt();
  });
  $('#promptModal').addEventListener('click', (e) => { if (e.target === $('#promptModal')) closePrompt(); });

  // settings nav
  $$('.settings-nav-item').forEach(btn => {
    btn.addEventListener('click', () => {
      $$('.settings-nav-item').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      $$('.settings-section').forEach(s => s.classList.remove('active'));
      $(`#section-${btn.dataset.section}`)?.classList.add('active');
    });
  });

  // appearance inputs
  const colorBindings = [
    ['#setAccent', 'accent', '#setAccentVal'],
    ['#setBg', 'bg', '#setBgVal'],
    ['#setSurface', 'surface', '#setSurfaceVal'],
    ['#setText', 'text', '#setTextVal']
  ];
  for (const [sel, key, valSel] of colorBindings) {
    $(sel).addEventListener('input', (e) => {
      state.settings.theme[key] = e.target.value;
      $(valSel).textContent = e.target.value;
      // auto-derive companion colors
      if (key === 'accent') state.settings.theme.accent2 = e.target.value;
      saveSettings();
    });
  }

  $('#setRadius').addEventListener('input', (e) => {
    state.settings.theme.radius = +e.target.value;
    $('#setRadiusVal').textContent = `${e.target.value}px`;
    saveSettings();
  });
  $('#setScale').addEventListener('input', (e) => {
    state.settings.theme.uiScale = +e.target.value;
    $('#setScaleVal').textContent = `${e.target.value}%`;
    saveSettings();
  });
  $('#setDensity').addEventListener('change', (e) => {
    state.settings.theme.density = e.target.value; saveSettings();
  });
  $('#setNewtabBg').addEventListener('change', (e) => {
    state.settings.theme.newTabBackground = e.target.value;
    $('#rowNewtabImage').style.display = e.target.value === 'image' ? '' : 'none';
    saveSettings();
  });
  $('#btnPickNewtabImage').addEventListener('click', async () => {
    const p = await api.pickImage();
    if (!p) return;
    state.settings.theme.newTabImage = `file://${p.replace(/\\/g, '/')}`;
    state.settings.theme.newTabBackground = 'image';
    $('#setNewtabBg').value = 'image';
    $('#rowNewtabImage').style.display = '';
    saveSettings(); toast('фон обновлён');
  });
  $('#setCustomCss').addEventListener('input', (e) => {
    state.settings.theme.customCss = e.target.value; saveSettings();
  });
  $('#btnResetTheme').addEventListener('click', () => {
    const def = {
      name: 'graphite-violet', bg: '#121216', bg2: '#18181f', bg3: '#1f1f29',
      surface: '#23232e', surface2: '#2b2b38', border: '#333344',
      text: '#e8e8ef', textMuted: '#a2a2b3', accent: '#8b5cf6', accent2: '#a78bfa',
      danger: '#ef4444', radius: 12, density: 'comfortable', uiScale: 100,
      newTabBackground: 'gradient', newTabImage: '', customCss: ''
    };
    state.settings.theme = def; saveSettings(); fillSettingsUi(); toast('тема сброшена');
  });

  // font inputs
  $('#setFontFamily').addEventListener('change', async (e) => {
    if (e.target.value === '__custom__') {
      if (!state.settings.font.filePath) {
        toast('сначала загрузи шрифт');
        e.target.value = state.settings.font.family || 'Inter';
        return;
      }
      state.settings.font.source = 'custom';
    } else {
      state.settings.font.source = 'builtin';
      state.settings.font.family = e.target.value;
    }
    saveSettings(); await applyFont(); $('#fontPreviewText').style.fontFamily = document.documentElement.style.getPropertyValue('--font-ui');
  });
  $('#btnImportFont').addEventListener('click', async () => {
    const res = await api.importFont();
    if (!res) return;
    state.settings.font.source = 'custom';
    state.settings.font.filePath = res.path;
    state.settings.font.customName = res.name;
    state.settings.font.family = res.name;
    saveSettings();
    await applyFont();
    fillSettingsUi();
    toast(`шрифт «${res.name}» загружен`);
  });
  $('#setFontSize').addEventListener('input', (e) => {
    state.settings.font.size = +e.target.value;
    $('#setFontSizeVal').textContent = `${e.target.value}px`;
    saveSettings();
  });
  $('#setFontApplyPages').addEventListener('change', (e) => {
    state.settings.font.applyToPages = e.target.checked;
    saveSettings();
  });

  // new tab / sidebar
  $('#setShowSidebar').addEventListener('change', (e) => {
    state.settings.general.showSidebar = e.target.checked; saveSettings(); renderSidebar();
  });
  $('#setShowBookmarksBar').addEventListener('change', (e) => {
    state.settings.general.showBookmarksBar = e.target.checked; saveSettings(); renderBookmarks();
  });

  // privacy
  const privacyBindings = [
    ['#setAdblock', 'adblock'],
    ['#setThirdPartyCookies', 'blockThirdPartyCookies'],
    ['#setHttpsOnly', 'httpsOnly'],
    ['#setDoh', 'doh'],
    ['#setWebrtcBlock', 'webrtcBlock'],
    ['#setDnt', 'sendDNT'],
    ['#setClearOnExit', 'clearOnExit']
  ];
  for (const [sel, key] of privacyBindings) {
    $(sel).addEventListener('change', (e) => {
      state.settings.privacy[key] = e.target.checked;
      saveSettings();
    });
  }
  $('#setDohProvider').addEventListener('change', (e) => {
    state.settings.privacy.dohProvider = e.target.value; saveSettings();
  });
  $('#setSearchEngine').addEventListener('change', (e) => {
    state.settings.searchEngine = e.target.value; saveSettings();
  });

  // permissions
  $('#setPrivatePermissions').addEventListener('change', (e) => {
    state.settings.privacy.privatePermissions = e.target.value; saveSettings();
  });
  $('#permissionSearch').addEventListener('input', (e) => {
    state.permissionFilter = e.target.value;
    renderPermissions();
  });
  $('#btnAddPermissionSite').addEventListener('click', showAddPermissionSitePrompt);
  $('#btnClearPermissions').addEventListener('click', async () => {
    await api.clearPermissions();
    state.permissionFilter = '';
    $('#permissionSearch').value = '';
    await loadPermissions();
    toast('все разрешения сброшены');
  });
  $('#btnPermAllowOnce').addEventListener('click', () => closePermissionRequest('allow'));
  $('#btnPermAllowAlways').addEventListener('click', () => closePermissionRequest('allow-always'));
  $('#btnPermDeny').addEventListener('click', () => closePermissionRequest('deny'));
  $('#btnPermDenyAlways').addEventListener('click', () => closePermissionRequest('deny-always'));
  $('#btnClosePermission').addEventListener('click', () => closePermissionRequest('deny'));
  $('#permissionModal').addEventListener('click', (e) => {
    if (e.target === $('#permissionModal')) closePermissionRequest('deny');
  });
  $('#btnDisplayCancel').addEventListener('click', closeDisplaySourceRequest);
  $('#btnCloseDisplay').addEventListener('click', closeDisplaySourceRequest);
  $('#displayModal').addEventListener('click', (e) => {
    if (e.target === $('#displayModal')) closeDisplaySourceRequest();
  });

  // data
  $('#btnClearData').addEventListener('click', async () => {
    const ok = await api.clearBrowsingData();
    toast(ok ? 'данные очищены' : 'не удалось очистить');
  });
  $('#btnExportSettings').addEventListener('click', async () => {
    const ok = await api.exportSettings();
    toast(ok ? 'настройки экспортированы' : 'экспорт отменён');
  });
  $('#btnImportSettings').addEventListener('click', async () => {
    const res = await api.importSettings();
    if (!res || res.error) { toast('ошибка импорта'); return; }
    state.settings = res;
    applyAll();
    fillSettingsUi();
    toast('настройки импортированы');
  });

  // about links
  $('#btnAboutRepo').addEventListener('click', () => api.openExternal('https://github.com/ik1rlugmd/ik1rluonium'));
  $('#btnAboutIssues').addEventListener('click', () => api.openExternal('https://github.com/ik1rlugmd/ik1rluonium/issues'));

  // keyboard — максимально близко к google chrome
  document.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    const inField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);

    // навигация по вкладкам
    if (mod && key === 'tab') {
      e.preventDefault(); cycleTab(e.shiftKey ? -1 : 1); return;
    }
    if (mod && (e.key === 'PageDown' || e.key === 'PageUp')) {
      e.preventDefault(); cycleTab(e.key === 'PageDown' ? 1 : -1); return;
    }
    if (mod && /^[1-9]$/.test(e.key)) {
      e.preventDefault();
      if (e.key === '9') switchTabByIndex(state.tabs.length - 1);
      else switchTabByIndex(+e.key - 1);
      return;
    }
    if (mod && e.key === '0') { e.preventDefault(); setActiveZoom(0); return; }
    if (mod && (e.key === '+' || e.key === '=')) { e.preventDefault(); setActiveZoom(1); return; }
    if (mod && e.key === '-') { e.preventDefault(); setActiveZoom(-1); return; }

    // создание/закрытие
    if (mod && e.shiftKey && key === 'n') { e.preventDefault(); createTab(NEWTAB_URL, { private: true }); return; }
    if (mod && e.shiftKey && key === 't') { e.preventDefault(); reopenClosedTab(); return; }
    if (mod && e.shiftKey && key === 'w') { e.preventDefault(); api.close(); return; }
    if (mod && e.shiftKey && key === 'b') { e.preventDefault(); toggleBookmarksBar(); return; }
    if (mod && e.shiftKey && key === 'e') { e.preventDefault(); openSettings('extensions'); return; }
    if (mod && e.shiftKey && key === 'i') { e.preventDefault(); devToolsActive(); return; }
    if (mod && e.shiftKey && key === 'j') { e.preventDefault(); devToolsActive(); return; }
    if (mod && e.shiftKey && key === 'r') { e.preventDefault(); hardReloadActive(); return; }
    if (mod && e.shiftKey && key === 'a') { e.preventDefault(); openTabSwitcher(); return; }
    if (mod && e.shiftKey && key === 's') { e.preventDefault(); captureActiveScreenshot(); return; }
    if (mod && e.shiftKey && key === 'delete') {
      e.preventDefault();
      api.clearBrowsingData().then(() => toast('данные очищены'));
      return;
    }
    if (mod && key === 'n') { e.preventDefault(); api.newWindow(); return; }
    if (mod && key === 't') { e.preventDefault(); createTab(NEWTAB_URL); return; }
    if (mod && key === 'w') { e.preventDefault(); if (state.activeTabId) closeTab(state.activeTabId); return; }

    // адресная строка / поиск
    if (mod && (key === 'l' || key === 'k' || key === 'e')) {
      e.preventDefault(); $('#addressInput').focus(); return;
    }
    if (e.altKey && key === 'd') { e.preventDefault(); $('#addressInput').focus(); return; }
    if (mod && key === 'f') { e.preventDefault(); openFindBar(); return; }
    if (mod && key === 'g') { e.preventDefault(); if (state.findActive) runFind(!e.shiftKey); else openFindBar(); return; }

    // история / загрузки / закладки / печать / исходники
    if (mod && key === 'h') { e.preventDefault(); toggleHistoryPanel(); return; }
    if (mod && key === 'j') { e.preventDefault(); toggleDownloadsPanel(); return; }
    if (mod && key === 'd') { e.preventDefault(); toggleBookmark(); return; }
    if (mod && key === 'p') { e.preventDefault(); printActive(); return; }
    if (mod && key === 'u') { e.preventDefault(); viewSourceActive(); return; }
    if (mod && key === 'm') { e.preventDefault(); toggleMuteActive(); return; }

    // обновление и навигация
    if (mod && key === 'r') { e.preventDefault(); const t = activeTab(); if (t && !isInternal(t.url)) t.view.reload(); return; }
    if (e.key === 'F5' && !inField) {
      e.preventDefault(); const t = activeTab(); if (t && !isInternal(t.url)) t.view.reload(); return;
    }
    if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); const t = activeTab(); if (t?.view?.canGoBack()) t.view.goBack(); return; }
    if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); const t = activeTab(); if (t?.view?.canGoForward()) t.view.goForward(); return; }
    if (!mod && !e.altKey && e.key === 'Backspace' && !inField) {
      const t = activeTab(); if (t?.view?.canGoBack()) { e.preventDefault(); t.view.goBack(); }
      return;
    }
    if (e.key === 'F11') { e.preventDefault(); api.toggleFullscreen(); return; }

    // escape: закрыть найденное/панели/модалки или остановить загрузку
    if (e.key === 'Escape') {
      if (!$('#tabSwitcherModal').classList.contains('hidden')) { closeTabSwitcher(); return; }
      if (!$('#permissionModal').classList.contains('hidden')) { closePermissionRequest('deny'); return; }
      if (!$('#displayModal').classList.contains('hidden')) { closeDisplaySourceRequest(); return; }
      if (!$('#settingsModal').classList.contains('hidden')) { $('#settingsModal').classList.add('hidden'); return; }
      if (!$('#promptModal').classList.contains('hidden')) { closePrompt(); return; }
      if (state.findActive) { closeFindBar(); return; }
      if (!$('#downloadsPanel').classList.contains('hidden')) { $('#downloadsPanel').classList.add('hidden'); return; }
      if (!$('#historyPanel').classList.contains('hidden')) { $('#historyPanel').classList.add('hidden'); return; }
      stopLoadingActive();
    }
  });

  // external open request from main
  api.onOpenUrlInNewTab((url) => createTab(url, { activate: false }));
  api.onPermissionRequest((req) => openPermissionRequest(req));
  api.onDisplaySourceRequest((req) => openDisplaySourceRequest(req));
  api.onPermissionsUpdate((sites) => {
    state.permissionSites = sites || [];
    renderPermissions();
    updateSitePermissionIndicator(activeTab()?.url);
  });
}

function showAddTilePrompt() {
  showPrompt('добавить сайт на стартовую страницу', (name, url) => {
    let domain = url;
    try { domain = new URL(normalizeUrl(url)).hostname; } catch { /* ignore */ }
    state.settings.startTiles.push({
      id: uid('tile'),
      name,
      url: normalizeUrl(url),
      icon: `https://www.google.com/s2/favicons?domain=${domain}&sz=32`,
      builtin: false
    });
    saveSettings(); renderTiles(); renderTilesEditor(); toast('сайт добавлен');
  });
}

function renderDownloads() {
  const wrap = $('#downloadsList');
  if (!state.downloads.length) {
    wrap.innerHTML = '<div class="empty-note">загрузок пока нет</div>';
    return;
  }
  wrap.innerHTML = state.downloads.map(d => `
    <div class="download-item" data-id="${escapeHtml(d.id)}">
      <div class="download-name">${escapeHtml(d.name)}</div>
      <div class="download-meta"><span>${escapeHtml(d.time)}</span><span>${escapeHtml(d.state || 'завершено')}</span></div>
      <div class="download-bar"><div style="width:${d.progress || 0}%"></div></div>
      <div class="download-actions">
        <button class="btn small secondary download-open">открыть файл</button>
        <button class="btn small secondary download-cancel">отмена</button>
      </div>
    </div>
  `).join('');

  $$('.download-open', wrap).forEach(btn => {
    btn.addEventListener('click', () => api.showDownloadItem(btn.closest('.download-item').dataset.id));
  });
  $$('.download-cancel', wrap).forEach(btn => {
    btn.addEventListener('click', () => api.cancelDownload(btn.closest('.download-item').dataset.id));
  });
}

function applyAll() {
  themeToCss(state.settings.theme);
  applyFont();
  renderTabs();
  renderAddress();
  renderNewTab();
  renderSidebar();
  fillSettingsUi();
}

/* ---------- init ---------- */

(async function init() {
  state.settings = await api.getSettings();
  const version = await api.getAppVersion();
  $('#appVersion').textContent = version;
  $('#aboutVersion').textContent = version;

  state.extensionApiPath = await api.getExtensionApiPath();
  await loadExtensions();
  await loadPermissions();

  bindEvents();
  initDownloads();
  applyAll();

  createTab(NEWTAB_URL, { activate: true });
})();
