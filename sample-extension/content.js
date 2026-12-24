(function () {
  if (window.__ik1rluoniumDemoInjected) return;
  window.__ik1rluoniumDemoInjected = true;

  const api = window.ik1rluoniumExt || {};

  function badge() {
    const el = document.createElement('div');
    el.className = 'ik1rluonium-demo-badge';
    el.innerHTML = `
      <span class="ik1rluonium-demo-dot"></span>
      <span class="ik1rluonium-demo-text">
        <strong>ik1rluonium</strong>
        <small id="ik1rluonium-demo-count">посещений: ...</small>
      </span>
      <button class="ik1rluonium-demo-btn" data-action="notify">привет</button>
      <button class="ik1rluonium-demo-btn" data-action="open">ютуб</button>
    `;

    el.querySelector('[data-action="notify"]').addEventListener('click', () => {
      if (api.notify) api.notify('привет от демо-расширения 🔥');
    });
    el.querySelector('[data-action="open"]').addEventListener('click', () => {
      if (api.openTab) api.openTab('https://www.youtube.com');
    });

    (document.body || document.documentElement).appendChild(el);

    if (api.storage) {
      Promise.resolve(api.storage.get('visits'))
        .then((value) => {
          const next = (Number(value) || 0) + 1;
          const node = document.getElementById('ik1rluonium-demo-count');
          if (node) node.textContent = `посещений: ${next}`;
          api.storage.set('visits', next);
        })
        .catch(() => {
          const node = document.getElementById('ik1rluonium-demo-count');
          if (node) node.textContent = 'посещений: 1';
        });
    }
  }

  if (document.body) badge();
  else document.addEventListener('DOMContentLoaded', badge, { once: true });
})();
