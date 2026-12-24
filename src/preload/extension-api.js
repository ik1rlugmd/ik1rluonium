/* API для локальных расширений ik1rluonium.
   Работает внутри webview и отправляет запросы хосту через sendToHost. */

const { contextBridge, ipcRenderer } = require('electron');

let seq = 0;
const pending = new Map();

ipcRenderer.on('ik-ext-api-response', (_event, message) => {
  if (!message || !pending.has(message.id)) return;
  const { resolve } = pending.get(message.id);
  pending.delete(message.id);
  resolve(message.result ?? null);
});

contextBridge.exposeInMainWorld('ik1rluoniumExtRaw', {
  call(action, payload = {}) {
    return new Promise((resolve) => {
      const id = `req-${Date.now().toString(36)}-${(++seq).toString(36)}`;
      pending.set(id, { resolve });
      ipcRenderer.sendToHost('ik-ext-api', { id, action, payload });
      // защита от зависшего ответа
      setTimeout(() => {
        if (pending.has(id)) { pending.delete(id); resolve(null); }
      }, 10000);
    });
  }
});
