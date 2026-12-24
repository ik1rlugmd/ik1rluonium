/* ============================================================
   ik1rluonium — реальная система разрешений сайтов
   ============================================================ */

const fs = require('fs');
const path = require('path');
const { desktopCapturer } = require('electron');

// канонические ключи, которые видит пользователь в настройках
const PERMISSION_CATALOG = {
  camera: { label: 'камера', desc: 'доступ к видеокамере' },
  microphone: { label: 'микрофон', desc: 'доступ к микрофону' },
  geolocation: { label: 'геолокация', desc: 'определение местоположения' },
  notifications: { label: 'уведомления', desc: 'показ системных уведомлений' },
  'clipboard-read': { label: 'буфер обмена', desc: 'чтение содержимого буфера обмена' },
  'display-capture': { label: 'захват экрана', desc: 'демонстрация экрана или окна' },
  'idle-detection': { label: 'активность', desc: 'определение активности пользователя' },
  midi: { label: 'MIDI', desc: 'доступ к MIDI-устройствам' },
  midiSysex: { label: 'MIDI SysEx', desc: 'отправка системных MIDI-сообщений' },
  fileSystem: { label: 'файлы', desc: 'доступ к файловой системе' },
  serial: { label: 'COM-порты', desc: 'доступ к последовательным портам' },
  usb: { label: 'USB', desc: 'доступ к USB-устройствам' },
  hid: { label: 'HID', desc: 'доступ к HID-устройствам' },
  'storage-access': { label: 'сторонние cookies', desc: 'доступ к данным в стороннем контексте' },
  'top-level-storage-access': { label: 'стороние cookies (вложение)', desc: 'доступ к cookies вложенных сайтов' },
  openExternal: { label: 'внешние ссылки', desc: 'открытие ссылок в других приложениях' },
  'window-management': { label: 'окна', desc: 'список и управление экранами' },
  'speaker-selection': { label: 'аудиовыход', desc: 'выбор устройства вывода звука' },
  keyboardLock: { label: 'клавиатура', desc: 'перехват нажатий клавиш' },
  mediaKeySystem: { label: 'DRM', desc: 'воспроизведение защищённого контента' },
  'local-fonts': { label: 'шрифты', desc: 'список локальных шрифтов' },
  sensors: { label: 'датчики', desc: 'доступ к датчикам устройства' },
  'screen-wake-lock': { label: 'экран', desc: 'не давать экрану засыпать' },
  'system-wake-lock': { label: 'система', desc: 'не давать системе засыпать' },
  nfc: { label: 'NFC', desc: 'доступ к NFC-модулю' },
  'persistent-storage': { label: 'постоянное хранилище', desc: 'сохранение данных между сессиями' },
  'background-sync': { label: 'фоновая синхронизация', desc: 'синхронизация в фоне' },
  'background-fetch': { label: 'фоновая загрузка', desc: 'загрузка данных в фоне' },
  'periodic-background-sync': { label: 'периодическая синхронизация', desc: 'регулярная фоновая синхронизация' },
  'payment-handler': { label: 'платежи', desc: 'доступ к платёжному обработчику' },
  'captured-surface-control': { label: 'управление захватом', desc: 'управление захваченной поверхностью' },
  'web-printing': { label: 'печать', desc: 'доступ к принтерам' },
  'smart-card': { label: 'смарт-карты', desc: 'доступ к смарт-картам' },
  vr: { label: 'VR', desc: 'доступ к VR-устройствам' },
  ar: { label: 'AR', desc: 'доступ к AR-устройствам' },
  'accessibility-events': { label: 'доступность', desc: 'события доступности' },
  unknown: { label: 'другой доступ', desc: 'запрос специального разрешения' }
};

// разрешения, которые не требуют диалога (низкий риск)
const AUTO_ALLOW = new Set([
  'fullscreen', 'pointerLock', 'clipboard-sanitized-write',
  'mediaKeySystem', 'speaker-selection', 'screen-wake-lock',
  'top-level-storage-access'
]);
const PRIVATE_AUTO_ALLOW = new Set(['fullscreen', 'pointerLock', 'clipboard-sanitized-write']);

// маппинг строк Electron -> канонические ключи
const ELECTRON_PERMISSION_MAP = {
  media: 'media', // разбирается отдельно по details.mediaTypes / mediaType
  camera: 'camera',
  microphone: 'microphone',
  geolocation: 'geolocation',
  notifications: 'notifications',
  'clipboard-read': 'clipboard-read',
  'clipboard-sanitized-write': 'clipboard-sanitized-write',
  'display-capture': 'display-capture',
  'idle-detection': 'idle-detection',
  midi: 'midi',
  midiSysex: 'midiSysex',
  fileSystem: 'fileSystem',
  serial: 'serial',
  usb: 'usb',
  hid: 'hid',
  'storage-access': 'storage-access',
  'top-level-storage-access': 'top-level-storage-access',
  openExternal: 'openExternal',
  'window-management': 'window-management',
  'speaker-selection': 'speaker-selection',
  keyboardLock: 'keyboardLock',
  mediaKeySystem: 'mediaKeySystem',
  'local-fonts': 'local-fonts',
  sensors: 'sensors',
  'screen-wake-lock': 'screen-wake-lock',
  'system-wake-lock': 'system-wake-lock',
  nfc: 'nfc',
  'persistent-storage': 'persistent-storage',
  'background-sync': 'background-sync',
  'background-fetch': 'background-fetch',
  'periodic-background-sync': 'periodic-background-sync',
  'payment-handler': 'payment-handler',
  'captured-surface-control': 'captured-surface-control',
  'web-printing': 'web-printing',
  'smart-card': 'smart-card',
  vr: 'vr',
  ar: 'ar',
  'accessibility-events': 'accessibility-events',
  fullscreen: 'fullscreen',
  pointerLock: 'pointerLock',
  unknown: 'unknown'
};

function originFromUrl(url) {
  if (!url) return null;
  try {
    const u = new URL(String(url));
    if (u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'file:' || u.protocol === 'ws:' || u.protocol === 'wss:') {
      if (u.origin && u.origin !== 'null') return u.origin;
      if (u.protocol === 'file:') return 'file://';
    }
  } catch { /* ignore */ }
  return null;
}

class PermissionManager {
  constructor(dataDir, getMainWindow, getSettings) {
    this.filePath = path.join(dataDir, 'permissions.json');
    this.getMainWindow = getMainWindow;
    this.getSettings = getSettings;
    this.data = this.load();
    this.privateData = new Map(); // partition -> { origin: { perm: status } }
    this.activePrompt = null;
    this.promptQueue = [];
    this.pendingPrompts = new Map();
    this.displayPicker = null;
    this.latestPrivatePartition = 'private';
  }

  load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf-8'));
        if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
      }
    } catch (e) {
      console.error('permissions load error', e);
    }
    return {};
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf-8');
    } catch (e) {
      console.error('permissions save error', e);
    }
  }

  statusFor(isPrivate, partition, origin, key) {
    if (!origin || !key) return 'ask';
    if (isPrivate) {
      const settings = this.getSettings?.() || {};
      if (settings.privacy?.privatePermissions === 'deny') return 'deny';
      const perPartition = this.privateData.get(partition) || {};
      return perPartition[origin]?.[key] || 'ask';
    }
    return this.data[origin]?.[key] || 'ask';
  }

  setStatus(isPrivate, partition, origin, key, status) {
    if (!origin || !key) return;
    if (isPrivate) {
      if (!this.privateData.has(partition)) this.privateData.set(partition, {});
      const perPartition = this.privateData.get(partition);
      if (!perPartition[origin]) perPartition[origin] = {};
      if (status === 'ask' || status === 'remove') delete perPartition[origin][key];
      else perPartition[origin][key] = status;
      return;
    }
    if (!this.data[origin]) this.data[origin] = {};
    if (status === 'ask' || status === 'remove') {
      delete this.data[origin][key];
      if (!Object.keys(this.data[origin]).length) delete this.data[origin];
    } else {
      this.data[origin][key] = status;
    }
    this.save();
  }

  forgetPrivatePartition(partition) {
    this.privateData.delete(partition);
    // отменяем активные и отложенные запросы закрытой приватной вкладки
    for (const [id, item] of [...this.pendingPrompts.entries()]) {
      if (item.isPrivate && item.partition === partition) this.finishPrompt(id, 'deny');
    }
    this.promptQueue = this.promptQueue.filter(item => !(item.isPrivate && item.partition === partition));
    if (this.displayPicker?.partition === partition) {
      const picker = this.displayPicker;
      this.displayPicker = null;
      picker.resolve(null);
    }
  }

  setPrivatePartition(partition) {
    if (partition) this.latestPrivatePartition = partition;
  }

  list() {
    return Object.entries(this.data)
      .filter(([, entries]) => entries && typeof entries === 'object' && Object.keys(entries).length)
      .map(([origin, entries]) => ({ origin, permissions: { ...entries } }))
      .sort((a, b) => a.origin.localeCompare(b.origin));
  }

  setFromUi(origin, key, status) {
    const cleanOrigin = originFromUrl(origin);
    if (!cleanOrigin || !PERMISSION_CATALOG[key]) return false;
    if (!['allow', 'deny', 'ask', 'remove'].includes(status)) return false;
    this.setStatus(false, 'main', cleanOrigin, key, status);
    return true;
  }

  addOrigin(origin) {
    const cleanOrigin = originFromUrl(origin);
    if (!cleanOrigin) return null;
    if (!this.data[cleanOrigin]) {
      this.data[cleanOrigin] = {};
      this.save();
    }
    return cleanOrigin;
  }

  removeOrigin(origin) {
    if (!this.data[origin]) return false;
    delete this.data[origin];
    this.save();
    return true;
  }

  clearAll() {
    this.data = {};
    this.privateData.clear();
    this.save();
    return true;
  }

  // разворачиваем запрос Electron в список канонических разрешений
  expandForRequest(permission, details, isCheck) {
    const mapped = ELECTRON_PERMISSION_MAP[permission];
    if (mapped === 'media') {
      if (isCheck) {
        const mediaType = details?.mediaType;
        if (mediaType === 'video') return ['camera'];
        if (mediaType === 'audio') return ['microphone'];
        return ['camera', 'microphone'];
      }
      const types = Array.isArray(details?.mediaTypes) ? details.mediaTypes : [];
      const keys = [];
      if (types.includes('video')) keys.push('camera');
      if (types.includes('audio')) keys.push('microphone');
      return keys.length ? keys : ['camera', 'microphone'];
    }
    return mapped ? [mapped] : [];
  }

  isLowRisk(key, isPrivate) {
    return (isPrivate ? PRIVATE_AUTO_ALLOW : AUTO_ALLOW).has(key);
  }

  bindSession(sess, isPrivate) {
    sess.setPermissionRequestHandler((webContents, permission, callback, details) => {
      const keys = this.expandForRequest(permission, details, false);
      const partition = isPrivate ? (webContents?.session?.partition || this.latestPrivatePartition) : 'main';
      const origin = originFromUrl(details?.securityOrigin) ||
        originFromUrl(details?.requestingUrl) ||
        originFromUrl(webContents?.getURL());

      // низкорисковые разрешения (полный экран, pointer lock и т.п.)
      const lowRisk = !keys.length || keys.every(k => this.isLowRisk(k, isPrivate));
      if (lowRisk) return callback(lowRisk);
      if (!origin) return callback(false);

      const statuses = keys.map(k => this.statusFor(isPrivate, partition, origin, k));
      if (statuses.includes('deny')) return callback(false);
      if (statuses.every(s => s === 'allow')) return callback(true);

      const askKeys = keys.filter((_, i) => statuses[i] === 'ask');
      this.prompt({ partition, isPrivate, origin, keys: askKeys, permission })
        .then(choice => {
          const allow = choice === 'allow' || choice === 'allow-always';
          if (choice === 'allow-always' || choice === 'deny-always') {
            for (const key of askKeys) {
              this.setStatus(isPrivate, partition, origin, key, allow ? 'allow' : 'deny');
            }
            this.notifyChange();
          }
          callback(allow);
        })
        .catch(() => callback(false));
    });

    sess.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
      const keys = this.expandForRequest(permission, details, true);
      const partition = isPrivate ? (webContents?.session?.partition || this.latestPrivatePartition) : 'main';
      const origin = originFromUrl(requestingOrigin) ||
        originFromUrl(details?.securityOrigin) ||
        originFromUrl(details?.requestingUrl) ||
        originFromUrl(webContents?.getURL());

      const lowRisk = !keys.length || keys.every(k => this.isLowRisk(k, isPrivate));
      if (lowRisk) return lowRisk;
      if (!origin) return true; // пусть request handler решит по requestingUrl
      const statuses = keys.map(k => this.statusFor(isPrivate, partition, origin, k));
      if (statuses.includes('deny')) return false;
      if (statuses.every(s => s === 'allow')) return true;
      return false; // 'ask' — navigator.permissions.query не врёт, а getUserMedia всё равно вызовет request handler
    });

    // реальный захват экрана (getDisplayMedia) с выбором источника
    try {
      sess.setDisplayMediaRequestHandler((request, callback) => {
        const origin = originFromUrl(request.securityOrigin);
        const partition = isPrivate ? this.latestPrivatePartition : 'main';
        if (!origin) return callback({});
        const status = this.statusFor(isPrivate, partition, origin, 'display-capture');
        const decide = (granted, remember) => {
          if (remember) {
            this.setStatus(isPrivate, partition, origin, 'display-capture', granted ? 'allow' : 'deny');
            this.notifyChange();
          }
          if (!granted) return callback({});
          desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 } })
            .then(sources => {
              if (!sources.length) return callback({});
              if (sources.length === 1) return callback({ video: sources[0] });
              this.pickDisplaySource(sources, origin, partition).then(source => callback(source ? { video: source } : {}));
            })
            .catch(err => { console.error('desktopCapturer error', err); callback({}); });
        };
        if (status === 'allow') return decide(true, false);
        if (status === 'deny') return decide(false, false);
        this.prompt({ partition, isPrivate, origin, keys: ['display-capture'], permission: 'display-capture' })
          .then(choice => decide(choice === 'allow' || choice === 'allow-always', choice.endsWith('-always')))
          .catch(() => callback({}));
      });
    } catch (e) {
      console.error('display media handler error', e);
    }
  }

  pickDisplaySource(sources, origin, partition) {
    return new Promise(resolve => {
      const win = this.getMainWindow?.();
      if (!win || win.isDestroyed()) return resolve(null);
      const id = `src-${Date.now()}`;
      this.displayPicker = { id, resolve, sources, partition };
      win.webContents.send('display-source-request', {
        id,
        origin,
        sources: sources.map((s, index) => ({
          id: s.id,
          index,
          name: s.name,
          thumbnail: s.thumbnail?.toDataURL?.() || ''
        }))
      });
      setTimeout(() => {
        if (this.displayPicker?.id === id) {
          this.displayPicker = null;
          resolve(null);
        }
      }, 60000);
    });
  }

  resolveDisplaySource(id, index) {
    const picker = this.displayPicker;
    if (!picker || picker.id !== id) return false;
    this.displayPicker = null;
    picker.resolve(index === null || index === undefined ? null : (picker.sources[index] || null));
    return true;
  }

  prompt({ partition, isPrivate, origin, keys, permission }) {
    return new Promise(resolve => {
      const id = `perm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const item = {
        id, partition, isPrivate, origin, keys, permission,
        resolve, settled: false, timer: null
      };
      this.pendingPrompts.set(id, item);
      this.promptQueue.push(item);
      this.processQueue();
    });
  }

  processQueue() {
    if (this.activePrompt || !this.promptQueue.length) return;
    const item = this.promptQueue.shift();
    this.activePrompt = item;
    const win = this.getMainWindow?.();
    if (!win || win.isDestroyed()) {
      this.finishPrompt(item.id, 'deny');
      return;
    }
    const items = item.keys.map(k => ({
      key: k,
      label: PERMISSION_CATALOG[k]?.label || k,
      desc: PERMISSION_CATALOG[k]?.desc || ''
    }));
    win.webContents.send('permission-request', {
      id: item.id,
      origin: item.origin,
      permission: item.permission,
      isPrivate: item.isPrivate,
      items,
      title: items.length > 1 ? 'запрос доступа к устройствам' : `запрос доступа: ${items[0].label}`
    });
    item.timer = setTimeout(() => this.finishPrompt(item.id, 'deny'), 60000);
  }

  finishPrompt(id, choice) {
    const item = this.pendingPrompts.get(id) || (this.activePrompt?.id === id ? this.activePrompt : null);
    if (!item || item.settled) return false;
    item.settled = true;
    if (item.timer) clearTimeout(item.timer);
    this.pendingPrompts.delete(id);
    if (this.activePrompt?.id === id) this.activePrompt = null;
    item.resolve(choice);
    this.processQueue();
    return true;
  }

  notifyChange() {
    const win = this.getMainWindow?.();
    if (win && !win.isDestroyed()) win.webContents.send('permissions-update', this.list());
  }
}

module.exports = { PermissionManager, PERMISSION_CATALOG, originFromUrl };
