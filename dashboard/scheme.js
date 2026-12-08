/* 深淺模式：預設跟著手機設定；按過開關後記住使用者的選擇（設定頁、觀看頁共用）
   放在 <head> 最前面同步執行，避免畫面先閃一下另一種顏色 */
(function () {
  var KEY = 'rt_scheme';
  var sys = matchMedia('(prefers-color-scheme: dark)');
  var THEME_COLOR = { light: '#fdf8e1', dark: '#16202e' };
  var saved = function () { try { return localStorage.getItem(KEY); } catch (e) { return null; } };
  var current = function () { return saved() || (sys.matches ? 'dark' : 'light'); };
  var root = document.documentElement;

  function apply(notify) {
    var s = current();
    root.dataset.scheme = s;
    root.style.colorScheme = s; // 日期、下拉選單等系統元件也跟著換色
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) m.content = THEME_COLOR[s];
    if (notify) document.dispatchEvent(new CustomEvent('schemechange', { detail: s }));
  }
  apply(false);
  sys.addEventListener('change', function () { if (!saved()) apply(true); });
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-scheme-toggle]');
    if (!b) return;
    try { localStorage.setItem(KEY, current() === 'dark' ? 'light' : 'dark'); } catch (err) { /* 無痕模式：只切這一次 */ }
    apply(true);
  });

  window.Scheme = { isDark: function () { return current() === 'dark'; } };
})();
