/* Service Worker：讓網站可以「加到主畫面」當 App 用。
   策略：網路優先 → 有網路一律拿最新版（改版後不用清快取）；沒網路時才用上次存下的頁面。
   只處理本網站的檔案；Apps Script、地圖圖磚、CDN 等外部請求完全不經過這裡。 */
const CACHE = 'rt-shell-v5';
const SHELL = ['setup.html', 'index.html', 'style.css', 'scheme.js', 'icons.js', 'config.js', 'avatars.js', 'common.js', 'share.js', 'selfie.js', 'setup.js', 'app.js', 'pwa.js',
  'manifest.json', 'icons/icon-192.png', 'icons/icon.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  // 頁面（index.html?r=…）不分網址參數存同一份，避免每個觀看連結各存一份
  const key = req.mode === 'navigate' ? url.origin + url.pathname : req;
  e.respondWith(fetch(req).then((res) => {
    if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(key, copy)); }
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: req.mode === 'navigate' })
    .then((hit) => hit || (req.mode === 'navigate' ? caches.match('setup.html') : undefined))
    .then((hit) => hit || Response.error())));
});
