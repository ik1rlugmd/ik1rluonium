const { app, BrowserWindow, ipcMain, session, dialog, Menu, shell, clipboard, nativeTheme, webContents: electronWebContents } = require('electron');
const path = require('path');
const fs = require('fs');
const https = require('https');
const http = require('http');

const IS_DEV = !app.isPackaged;
const USER_DATA = app.getPath('userData');
const DATA_DIR = path.join(USER_DATA, 'ik1rluonium-data');
const SETTINGS_PATH = path.join(DATA_DIR, 'settings.json');
const FONTS_DIR = path.join(DATA_DIR, 'fonts');
const EXTENSIONS_DIR = path.join(DATA_DIR, 'extensions');
const EXT_STATE_PATH = path.join(DATA_DIR, 'extension-state.json');
const EXT_STORAGE_DIR = path.join(DATA_DIR, 'extension-storage');
const PERMISSIONS_PATH = path.join(DATA_DIR, 'permissions.json');
const SAMPLE_EXT_SOURCE = path.join(__dirname, '..', '..', 'sample-extension');
const { PermissionManager, PERMISSION_CATALOG } = require('./permissions');

function ensureDirs() {
  for (const dir of [DATA_DIR, FONTS_DIR, EXTENSIONS_DIR, EXT_STORAGE_DIR]) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  }
}

function loadExtensionState() {
  try {
    if (fs.existsSync(EXT_STATE_PATH)) return JSON.parse(fs.readFileSync(EXT_STATE_PATH, 'utf-8'));
  } catch (e) { console.error('extension state error', e); }
  return {};
}

function saveExtensionState(state) {
  fs.writeFileSync(EXT_STATE_PATH, JSON.stringify(state, null, 2), 'utf-8');
}

function installSampleExtension() {
  ensureDirs();
  const dest = path.join(EXTENSIONS_DIR, 'ik1rluonium-demo');
  if (fs.existsSync(dest)) return;
  if (!fs.existsSync(SAMPLE_EXT_SOURCE)) return;
  fs.cpSync(SAMPLE_EXT_SOURCE, dest, { recursive: true });
  const state = loadExtensionState();
  if (state['ik1rluonium-demo'] === undefined) {
    state['ik1rluonium-demo'] = true;
    saveExtensionState(state);
  }
}

function defaultSettings() {
  return {
    theme: {
      name: 'graphite-violet',
      bg: '#121216',
      bg2: '#18181f',
      bg3: '#1f1f29',
      surface: '#23232e',
      surface2: '#2b2b38',
      border: '#333344',
      text: '#e8e8ef',
      textMuted: '#a2a2b3',
      accent: '#8b5cf6',
      accent2: '#a78bfa',
      danger: '#ef4444',
      radius: 12,
      density: 'comfortable',
      uiScale: 100,
      newTabBackground: 'gradient',
      newTabImage: '',
      customCss: ''
    },
    font: {
      family: 'Inter',
      source: 'builtin',
      filePath: '',
      applyToPages: false,
      size: 14
    },
    startTiles: [
      { id: 'yt', name: 'YouTube', url: 'https://www.youtube.com', icon: 'https://www.youtube.com/favicon.ico', builtin: true },
      { id: 'wa', name: 'WhatsApp Web', url: 'https://web.whatsapp.com', icon: 'https://web.whatsapp.com/favicon.ico', builtin: true },
      { id: 'tg', name: 'Telegram Web', url: 'https://web.telegram.org', icon: 'https://web.telegram.org/favicon.ico', builtin: true },
      { id: 'vk', name: 'VK', url: 'https://vk.com', icon: 'https://vk.com/favicon.ico', builtin: true },
      { id: 'max', name: 'MAX Web', url: 'https://web.max.ru', icon: 'https://max.ru/favicon.ico', builtin: true }
    ],
    pinnedSidebar: [
      { id: 'wa', name: 'WhatsApp', url: 'https://web.whatsapp.com' },
      { id: 'tg', name: 'Telegram', url: 'https://web.telegram.org' },
      { id: 'vk', name: 'VK', url: 'https://vk.com' }
    ],
    searchEngine: 'https://www.google.com/search?q=%s',
    homeUrl: 'ik1rluonium://newtab',
    privacy: {
      adblock: true,
      blockTrackers: true,
      blockThirdPartyCookies: true,
      httpsOnly: true,
      doh: true,
      dohProvider: 'https://cloudflare-dns.com/dns-query',
      webrtcBlock: true,
      clearOnExit: true,
      sendDNT: true,
      privatePermissions: 'ask'
    },
    general: {
      restoreTabs: false,
      showSidebar: true,
      showBookmarksBar: false,
      downloadsPath: app.getPath('downloads'),
      language: 'ru'
    },
    bookmarks: [],
    history: [],
    zoomLevels: {}
  };
}

function loadSettings() {
  ensureDirs();
  try {
    if (fs.existsSync(SETTINGS_PATH)) {
      const raw = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf-8'));
      // shallow merge with defaults to survive updates
      const def = defaultSettings();
      return {
        ...def,
        ...raw,
        theme: { ...def.theme, ...(raw.theme || {}) },
        font: { ...def.font, ...(raw.font || {}) },
        privacy: { ...def.privacy, ...(raw.privacy || {}) },
        general: { ...def.general, ...(raw.general || {}) },
        startTiles: Array.isArray(raw.startTiles) ? raw.startTiles : def.startTiles,
        pinnedSidebar: Array.isArray(raw.pinnedSidebar) ? raw.pinnedSidebar : def.pinnedSidebar,
        bookmarks: Array.isArray(raw.bookmarks) ? raw.bookmarks : [],
        history: Array.isArray(raw.history) ? raw.history : [],
        zoomLevels: raw.zoomLevels && typeof raw.zoomLevels === 'object' && !Array.isArray(raw.zoomLevels) ? raw.zoomLevels : {}
      };
    }
  } catch (e) {
    console.error('settings load error', e);
  }
  const def = defaultSettings();
  saveSettings(def);
  return def;
}

function saveSettings(data) {
  ensureDirs();
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(data, null, 2), 'utf-8');
}

let settings = null;
let mainWindow = null;
let permissionManager = null;
const privatePartitions = new Set();
const downloads = [];

// Simple built-in tracker blocklist (small but real)
const TRACKER_HOSTS = [
  'doubleclick.net', 'googleadservices.com', 'googlesyndication.com',
  'google-analytics.com', 'googletagmanager.com', 'facebook.net',
  'connect.facebook.net', 'mc.yandex.ru', 'an.yandex.ru', 'yandex.ru/ads',
  'ads.yahoo.com', 'adservice.google.com', 'bat.bing.com',
  'pixel.facebook.com', 'analytics.twitter.com', 'ads.twitter.com',
  'taboola.com', 'outbrain.com', 'criteo.com', 'scorecardresearch.com',
  'hotjar.com', 'mixpanel.com', 'segment.io', 'sentry.io'
];

function hostMatches(url, list) {
  try {
    const u = new URL(url);
    const h = u.hostname.toLowerCase();
    return list.some(t => h === t || h.endsWith('.' + t) || url.toLowerCase().includes(t));
  } catch {
    return false;
  }
}

function originOf(url) {
  try {
    const u = new URL(String(url || ''));
    if (['http:', 'https:', 'file:', 'ws:', 'wss:'].includes(u.protocol)) {
      return u.origin !== 'null' ? u.origin : (u.protocol === 'file:' ? 'file://' : null);
    }
  } catch { /* ignore */ }
  return null;
}

function isThirdParty(details) {
  const initiator = originOf(details.initiator);
  const target = originOf(details.url);
  return !!(initiator && target && initiator !== target && details.resourceType !== 'mainFrame');
}

function setupSession(sess, isPrivate) {
  const priv = settings.privacy || defaultSettings().privacy;
  const blockThirdParty = !!priv.blockThirdPartyCookies || isPrivate;

  // user agent tweak: keep normal chrome UA (electron default is fine) but DNT
  sess.setUserAgent(sess.getUserAgent().replace(/Electron\/[^\s]+/, '').replace(/\s{2,}/g, ' ').trim());

  // DNT / headers / third-party cookies
  sess.webRequest.onBeforeSendHeaders({ urls: ['*://*/*'] }, (details, callback) => {
    const headers = { ...details.requestHeaders };
    if (priv.sendDNT || isPrivate) headers['DNT'] = '1';
    if (isPrivate) headers['Sec-GPC'] = '1';
    if (blockThirdParty && isThirdParty(details)) {
      delete headers['Cookie'];
    }
    callback({ requestHeaders: headers });
  });

  if (blockThirdParty) {
    sess.webRequest.onHeadersReceived({ urls: ['*://*/*'] }, (details, callback) => {
      if (isThirdParty(details) && details.responseHeaders) {
        const headers = { ...details.responseHeaders };
        for (const key of Object.keys(headers)) {
          if (key.toLowerCase() === 'set-cookie') delete headers[key];
        }
        return callback({ responseHeaders: headers });
      }
      callback({});
    });
  }

  // Ad/tracker blocking
  sess.webRequest.onBeforeRequest({ urls: ['*://*/*'] }, (details, callback) => {
    const shouldBlock = (priv.adblock || priv.blockTrackers || isPrivate);
    if (shouldBlock && hostMatches(details.url, TRACKER_HOSTS)) {
      return callback({ cancel: true });
    }
    // https-only in private / when enabled
    if ((priv.httpsOnly || isPrivate) && details.url.startsWith('http://')) {
      try {
        const u = new URL(details.url);
        // allow localhost
        if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') {
          return callback({ cancel: false });
        }
        const upgraded = 'https://' + details.url.slice('http://'.length);
        return callback({ redirectURL: upgraded });
      } catch { /* ignore */ }
    }
    callback({ cancel: false });
  });

  // реальные разрешения сайтов (камера, микрофон, геолокация и т.д.)
  if (permissionManager) permissionManager.bindSession(sess, isPrivate);

  // DoH
  try {
    if (priv.doh || isPrivate) {
      const provider = (priv.dohProvider || 'https://cloudflare-dns.com/dns-query').trim();
      if (provider) {
        app.configureHostResolver({ secureDnsMode: 'secure', secureDnsServers: [provider] });
      }
    } else {
      app.configureHostResolver({ secureDnsMode: 'off' });
    }
  } catch (e) {
    console.error('DoH config error', e);
  }

  // WebRTC leak mitigation for private sessions (Electron 31: process-wide switch)
  if (isPrivate && priv.webrtcBlock) {
    try {
      if (typeof sess.setWebRTCIPHandlingPolicy === 'function') {
        sess.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
      } else {
        app.commandLine.appendSwitch('force-webrtc-ip-handling-policy', 'disable_non_proxied_udp');
      }
    } catch (e) { console.error('webrtc policy error', e); }
  }
}

function uid(prefix = 'id') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function publicDownloads() {
  return downloads.map(({ id, name, path, progress, state, time }) => ({ id, name, path, progress, state, time }));
}

function safeId(name) {
  return String(name || 'extension')
    .replace(/[^a-zA-Z0-9а-яА-Я _-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 64) || 'extension';
}

function readExtensions() {
  ensureDirs();
  const state = loadExtensionState();
  const list = [];
  for (const name of fs.readdirSync(EXTENSIONS_DIR)) {
    const dir = path.join(EXTENSIONS_DIR, name);
    if (!fs.statSync(dir).isDirectory()) continue;
    const manifestPath = path.join(dir, 'manifest.json');
    if (!fs.existsSync(manifestPath)) continue;
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
      list.push({
        id: name,
        name: manifest.name || name,
        version: manifest.version || '0.0.0',
        description: manifest.description || '',
        manifest,
        path: dir,
        enabled: state[name] !== false
      });
    } catch (e) {
      console.error('bad manifest in', name, e);
    }
  }
  return list;
}

function storagePath(extensionId) {
  return path.join(EXT_STORAGE_DIR, `${safeId(extensionId)}.json`);
}

function readExtensionStorage(extensionId) {
  const p = storagePath(extensionId);
  try {
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf-8'));
  } catch (e) { console.error('storage read error', e); }
  return {};
}

function writeExtensionStorage(extensionId, data) {
  fs.writeFileSync(storagePath(extensionId), JSON.stringify(data, null, 2), 'utf-8');
}

function createWindow() {
  ensureDirs();
  installSampleExtension();
  settings = loadSettings();

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 980,
    minHeight: 640,
    backgroundColor: settings.theme.bg || '#121216',
    title: 'Ik1rluonium',
    frame: false,
    titleBarStyle: 'hidden',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: true,
      spellcheck: false
    }
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    // open external target=_blank in same app via IPC event
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('open-url-in-new-tab', url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => { mainWindow = null; });
  setupSession(session.defaultSession, false);
  setupSession(session.fromPartition('persist:ik1rluonium-main'), false);

  // real download tracking for both normal and private sessions
  const bindDownloads = (sess) => {
    sess.on('will-download', (event, item, webContents) => {
      const isPrivate = webContents?.session && privatePartitions.has(webContents.session.partition);
      const fileName = item.getFilename();
      const id = uid();
      const entry = {
        id,
        name: fileName,
        path: '',
        progress: 0,
        state: isPrivate ? 'приватно' : 'загрузка',
        time: new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }),
        item
      };
      downloads.unshift(entry);
      if (downloads.length > 50) downloads.pop();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('downloads-update', publicDownloads());
      }

      item.on('updated', (_event, stateName) => {
        if (stateName === 'progressing') {
          const total = item.getTotalBytes();
          const received = item.getReceivedBytes();
          entry.progress = total ? Math.round((received / total) * 100) : 0;
          entry.state = isPrivate ? 'приватно' : `${entry.progress}%`;
        } else if (stateName === 'interrupted') {
          entry.state = 'прервано';
        }
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('downloads-update', publicDownloads());
        }
      });

      item.once('done', (_event, stateName) => {
        entry.path = item.getSavePath();
        entry.progress = stateName === 'completed' ? 100 : entry.progress;
        entry.state = stateName === 'completed'
          ? 'готово'
          : stateName === 'cancelled' ? 'отменено' : 'ошибка';
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('downloads-update', publicDownloads());
        }
      });
    });
  };
  bindDownloads(session.defaultSession);
  bindDownloads(session.fromPartition('persist:ik1rluonium-main'));

  // Apply DoH globally based on settings (affects default resolver)
  try {
    const priv = settings.privacy || {};
    if (priv.doh) {
      app.configureHostResolver({ secureDnsMode: 'secure', secureDnsServers: [priv.dohProvider || 'https://cloudflare-dns.com/dns-query'] });
    }
  } catch (e) { console.error(e); }
}

app.whenReady().then(() => {
  ensureDirs();
  installSampleExtension();
  settings = loadSettings();
  permissionManager = new PermissionManager(
    DATA_DIR,
    () => mainWindow || BrowserWindow.getFocusedWindow(),
    () => settings
  );

  // WebRTC IP leak mitigation (command-line switch must be set before renderers start)
  try {
    if (settings.privacy?.webrtcBlock) {
      app.commandLine.appendSwitch('force-webrtc-ip-handling-policy', 'disable_non_proxied_udp');
    }
  } catch (e) { console.error('webrtc switch error', e); }

  // Register ik1rluonium protocol for newtab
  // (not strictly necessary, we handle in renderer, but nice to have)
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', async () => {
  try {
    settings = loadSettings();
    if (settings.privacy && settings.privacy.clearOnExit) {
      for (const s of [session.defaultSession, session.fromPartition('persist:ik1rluonium-main')]) {
        await s.clearStorageData();
        await s.clearCache();
        await s.clearAuthCache();
        await s.clearHostResolverCache();
      }
    }
    // clear private partitions
    for (const part of privatePartitions) {
      try {
        permissionManager?.forgetPrivatePartition(part);
        const s = session.fromPartition(part);
        await s.clearStorageData();
        await s.clearCache();
      } catch (e) { /* ignore */ }
    }
  } catch (e) {
    console.error('cleanup error', e);
  }
});

// IPC
ipcMain.handle('get-settings', () => {
  settings = loadSettings();
  return settings;
});

ipcMain.handle('save-settings', (e, next) => {
  settings = { ...loadSettings(), ...next };
  // deep-ish merge for known objects
  const def = defaultSettings();
  settings.theme = { ...def.theme, ...(next.theme || settings.theme || {}) };
  settings.font = { ...def.font, ...(next.font || settings.font || {}) };
  settings.privacy = { ...def.privacy, ...(next.privacy || settings.privacy || {}) };
  settings.general = { ...def.general, ...(next.general || settings.general || {}) };
  if (Array.isArray(next.startTiles)) settings.startTiles = next.startTiles;
  if (Array.isArray(next.pinnedSidebar)) settings.pinnedSidebar = next.pinnedSidebar;
  if (Array.isArray(next.bookmarks)) settings.bookmarks = next.bookmarks;
  if (Array.isArray(next.history)) settings.history = next.history;
  if (next.zoomLevels && typeof next.zoomLevels === 'object') settings.zoomLevels = next.zoomLevels;
  saveSettings(settings);

  // re-apply DoH
  try {
    const priv = settings.privacy || {};
    if (priv.doh) {
      app.configureHostResolver({ secureDnsMode: 'secure', secureDnsServers: [priv.dohProvider || 'https://cloudflare-dns.com/dns-query'] });
    } else {
      app.configureHostResolver({ secureDnsMode: 'off' });
    }
  } catch (err) { console.error(err); }

  return settings;
});

ipcMain.handle('window-minimize', () => { if (mainWindow) mainWindow.minimize(); });
ipcMain.handle('window-maximize', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize(); else mainWindow.maximize();
});
ipcMain.handle('window-close', () => { if (mainWindow) mainWindow.close(); });
ipcMain.handle('window-is-maximized', () => mainWindow ? mainWindow.isMaximized() : false);
ipcMain.handle('window-new', () => createWindow());
ipcMain.handle('window-toggle-fullscreen', () => {
  if (mainWindow) mainWindow.setFullScreen(!mainWindow.isFullScreen());
});

ipcMain.handle('import-font', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Выбери шрифт',
    properties: ['openFile'],
    filters: [{ name: 'Fonts', extensions: ['ttf', 'otf', 'woff', 'woff2'] }]
  });
  if (res.canceled || !res.filePaths[0]) return null;
  const src = res.filePaths[0];
  const ext = path.extname(src).toLowerCase();
  const base = path.basename(src, ext).replace(/[^a-zA-Z0-9а-яА-Я _-]/g, '').slice(0, 60) || 'custom-font';
  const destName = base + ext;
  const dest = path.join(FONTS_DIR, destName);
  fs.copyFileSync(src, dest);
  return { name: base, path: dest, fileName: destName };
});

ipcMain.handle('get-font-data-url', async (e, fontPath) => {
  try {
    if (!fontPath || !fs.existsSync(fontPath)) return null;
    const buf = fs.readFileSync(fontPath);
    const ext = path.extname(fontPath).toLowerCase();
    const mime = ext === '.otf' ? 'font/otf' : ext === '.woff' ? 'font/woff' : ext === '.woff2' ? 'font/woff2' : 'font/ttf';
    const format = ext === '.otf' ? 'opentype' : ext === '.woff' ? 'woff' : ext === '.woff2' ? 'woff2' : 'truetype';
    return { url: `data:${mime};base64,${buf.toString('base64')}`, format };
  } catch (err) {
    console.error('font read error', err);
    return null;
  }
});

ipcMain.handle('pick-image', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Выбери картинку',
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }]
  });
  if (res.canceled || !res.filePaths[0]) return null;
  return res.filePaths[0];
});

ipcMain.handle('register-private-partition', (e, partitionName) => {
  privatePartitions.add(partitionName);
  permissionManager?.setPrivatePartition(partitionName);
  try {
    const s = session.fromPartition(partitionName);
    setupSession(s, true);
  } catch (err) { console.error(err); }
  return true;
});

ipcMain.handle('clear-private-partition', async (e, partitionName) => {
  try {
    permissionManager?.forgetPrivatePartition(partitionName);
    const s = session.fromPartition(partitionName);
    await s.clearStorageData();
    await s.clearCache();
    await s.clearAuthCache();
    await s.clearHostResolverCache();
  } catch (err) { console.error(err); }
  return true;
});

ipcMain.handle('clear-browsing-data', async () => {
  try {
    for (const s of [session.defaultSession, session.fromPartition('persist:ik1rluonium-main')]) {
      await s.clearStorageData();
      await s.clearCache();
      await s.clearAuthCache();
      await s.clearHostResolverCache();
    }
    return true;
  } catch (e) {
    console.error(e);
    return false;
  }
});

ipcMain.handle('get-app-version', () => app.getVersion());
ipcMain.handle('open-external', (e, url) => shell.openExternal(url));

ipcMain.handle('export-settings', async () => {
  const res = await dialog.showSaveDialog(mainWindow, {
    title: 'Экспорт настроек',
    defaultPath: 'ik1rluonium-settings.json',
    filters: [{ name: 'JSON', extensions: ['json'] }]
  });
  if (res.canceled || !res.filePath) return false;
  fs.writeFileSync(res.filePath, JSON.stringify(loadSettings(), null, 2), 'utf-8');
  return true;
});

ipcMain.handle('import-settings', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Импорт настроек',
    properties: ['openFile'],
    filters: [{ name: 'JSON', extensions: ['json'] }]
  });
  if (res.canceled || !res.filePaths[0]) return null;
  try {
    const data = JSON.parse(fs.readFileSync(res.filePaths[0], 'utf-8'));
    saveSettings({ ...defaultSettings(), ...data });
    settings = loadSettings();
    return settings;
  } catch (e) {
    return { error: e.message };
  }
});

ipcMain.handle('get-downloads-path', () => settings?.general?.downloadsPath || app.getPath('downloads'));
ipcMain.handle('get-downloads', () => publicDownloads());
ipcMain.handle('show-download-item', (e, id) => {
  const entry = downloads.find(d => d.id === id);
  if (entry?.path && fs.existsSync(entry.path)) shell.showItemInFolder(entry.path);
  else shell.openPath(app.getPath('downloads'));
});
ipcMain.handle('cancel-download', (e, id) => {
  const entry = downloads.find(d => d.id === id);
  if (entry?.item) entry.item.cancel();
  return true;
});

// ---------- extensions ----------

ipcMain.handle('get-extensions', () => readExtensions());

ipcMain.handle('get-extension-api-path', () => path.join(__dirname, '..', 'preload', 'extension-api.js'));

ipcMain.handle('install-extension', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'установить расширение (папка с manifest.json)',
    properties: ['openDirectory', 'openFile'],
    filters: [{ name: 'Manifest', extensions: ['json'] }]
  });
  if (res.canceled || !res.filePaths[0]) return null;

  let source = res.filePaths[0];
  try {
    if (fs.statSync(source).isFile()) source = path.dirname(source);
  } catch { return null; }

  const manifestPath = path.join(source, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    dialog.showMessageBox(mainWindow, {
      type: 'error',
      title: 'не расширение',
      message: 'в выбранной папке нет manifest.json',
      buttons: ['ок']
    });
    return null;
  }

  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')); }
  catch (e) {
    dialog.showMessageBox(mainWindow, { type: 'error', title: 'ошибка', message: `manifest.json повреждён: ${e.message}`, buttons: ['ок'] });
    return null;
  }

  let id = safeId(manifest.name || path.basename(source));
  let dest = path.join(EXTENSIONS_DIR, id);
  let n = 2;
  while (fs.existsSync(dest)) { dest = path.join(EXTENSIONS_DIR, `${id}-${n}`); n++; }
  id = path.basename(dest);

  fs.cpSync(source, dest, { recursive: true });
  const state = loadExtensionState();
  state[id] = true;
  saveExtensionState(state);
  return id;
});

ipcMain.handle('toggle-extension', (e, id, enabled) => {
  const state = loadExtensionState();
  state[id] = !!enabled;
  saveExtensionState(state);
  return readExtensions();
});

ipcMain.handle('remove-extension', async (e, id) => {
  const ext = readExtensions().find(x => x.id === id);
  if (!ext) return false;
  const res = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    buttons: ['удалить', 'отмена'],
    defaultId: 1,
    cancelId: 1,
    title: 'удалить расширение',
    message: `удалить «${ext.name}»?`,
    detail: 'файлы расширения будут удалены с диска.'
  });
  if (res.response !== 0) return false;
  fs.rmSync(ext.path, { recursive: true, force: true });
  const state = loadExtensionState();
  delete state[id];
  saveExtensionState(state);
  const sp = storagePath(id);
  if (fs.existsSync(sp)) fs.rmSync(sp, { force: true });
  return true;
});

ipcMain.handle('open-extensions-folder', () => {
  ensureDirs();
  shell.openPath(EXTENSIONS_DIR);
  return EXTENSIONS_DIR;
});

ipcMain.handle('read-extension-file', (e, extensionId, relativePath) => {
  const ext = readExtensions().find(x => x.id === extensionId);
  if (!ext) return null;
  const clean = String(relativePath || '').replace(/^[/\\]+/, '').replace(/([/\\])\.\.([/\\]|$)/g, '');
  const full = path.resolve(ext.path, clean);
  if (!full.startsWith(path.resolve(ext.path))) return null;
  try { return fs.readFileSync(full, 'utf-8'); }
  catch (err) { console.error('extension file error', err); return null; }
});

ipcMain.handle('ext-storage-get', (e, extensionId, key) => {
  const data = readExtensionStorage(extensionId);
  return key === undefined || key === null ? data : (data[key] ?? null);
});

ipcMain.handle('ext-storage-set', (e, extensionId, key, value) => {
  const data = readExtensionStorage(extensionId);
  data[key] = value;
  writeExtensionStorage(extensionId, data);
  return true;
});

ipcMain.handle('ext-storage-remove', (e, extensionId, key) => {
  const data = readExtensionStorage(extensionId);
  delete data[key];
  writeExtensionStorage(extensionId, data);
  return true;
});

ipcMain.handle('ext-print', (e) => {
  const win = BrowserWindow.getFocusedWindow();
  if (win) win.webContents.print({ printBackground: true });
  return true;
});

// ---------- permissions ----------

ipcMain.handle('get-permissions', () => ({
  sites: permissionManager ? permissionManager.list() : [],
  catalog: PERMISSION_CATALOG
}));

ipcMain.handle('get-permissions-catalog', () => PERMISSION_CATALOG);

ipcMain.handle('set-permission', (e, origin, key, status) => {
  return permissionManager ? permissionManager.setFromUi(origin, key, status) : false;
});

ipcMain.handle('add-permission-origin', (e, origin) => {
  return permissionManager ? permissionManager.addOrigin(origin) : null;
});

ipcMain.handle('remove-permission-origin', (e, origin) => {
  return permissionManager ? permissionManager.removeOrigin(origin) : false;
});

ipcMain.handle('clear-permissions', () => {
  return permissionManager ? permissionManager.clearAll() : false;
});

ipcMain.handle('permission-choice', (e, id, choice) => {
  return permissionManager ? permissionManager.finishPrompt(id, choice) : false;
});

ipcMain.handle('display-source-choice', (e, id, index) => {
  return permissionManager ? permissionManager.resolveDisplaySource(id, index) : false;
});

// ---------- screenshot ----------

ipcMain.handle('capture-screenshot', async (e, wcId) => {
  try {
    const wc = electronWebContents.fromId(Number(wcId));
    if (!wc || wc.isDestroyed()) return { error: 'вкладка недоступна' };
    const image = await wc.capturePage();
    if (image.isEmpty()) return { error: 'не удалось захватить страницу' };
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'сохранить снимок страницы',
      defaultPath: `ik1rluonium-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.png`,
      filters: [{ name: 'PNG', extensions: ['png'] }]
    });
    if (res.canceled || !res.filePath) return { canceled: true };
    fs.writeFileSync(res.filePath, image.toPNG());
    return { path: res.filePath };
  } catch (err) {
    console.error('screenshot error', err);
    return { error: err.message };
  }
});
