/* PWA：註冊 Service Worker；設定頁顯示「加到主畫面」提示（已安裝、已關閉提示時不顯示） */
(function () {
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }

  const bar = document.getElementById('installBar');
  if (!bar) return;
  const KEY = 'rt_install_dismissed_v1';
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  let dismissed = false;
  try { dismissed = localStorage.getItem(KEY) === '1'; } catch (e) { /* 忽略 */ }
  if (standalone || dismissed) return;

  const text = bar.querySelector('.ib-text'), go = bar.querySelector('[data-install]');
  const hide = () => { bar.hidden = true; };
  bar.querySelector('[data-close]').addEventListener('click', () => {
    hide();
    try { localStorage.setItem(KEY, '1'); } catch (e) { /* 忽略 */ }
  });

  // Android／電腦版 Chrome、Edge：攔下瀏覽器的安裝事件，改由我們的按鈕觸發
  let deferred = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e;
    text.textContent = '把這頁加到主畫面，下次點圖示就能直接打開';
    go.hidden = false;
    bar.hidden = false;
  });
  go.addEventListener('click', async () => {
    if (!deferred) return;
    deferred.prompt();
    const r = await deferred.userChoice.catch(() => null);
    deferred = null;
    if (r && r.outcome === 'accepted') hide();
  });
  window.addEventListener('appinstalled', hide);

  // iPhone Safari 沒有安裝事件，只能教使用者手動加
  if (/iphone|ipad|ipod/i.test(navigator.userAgent)) {
    text.textContent = '加到主畫面：點下方「分享」按鈕 →「加入主畫面」';
    go.hidden = true;
    bar.hidden = false;
  }
})();
