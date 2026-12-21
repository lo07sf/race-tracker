/* 設定頁（跑者用）：名字＋生日 → 專屬 OwnTracks 連結 → 開始 → 等待起跑／比賽中／完賽 */
(function () {
  'use strict';
  const RT = window.RT;
  const { apiPost, apiGet, errText, loadCourses, loadCourseGeo, courseLabel, fmtPace, fmtDur, fmtClock, fmtDate, fmtAgo, esc, avatarTag, viewerUrl, trackUrl, ownTracksConfigUrl, copyText } = RT;

  const $ = (id) => document.getElementById(id);
  const root = $('root'), sheetHost = $('sheetHost');
  const LS = 'rt_me_v1';
  // 自拍先隱藏（功能確認正常後再當彩蛋開放）：把 SELFIE_ON 改成 true 即可
  const SELFIE_ON = false;
  // 順序：帥又快的在前，狗派之後接貓派；最後兩個是搞笑彩蛋（蝸牛、醉漢），一樣顯示，滑到最後才看到
  const AV_IDS = ['cheetah', 'tiger', 'horse', 'antelope', 'corgi', 'cat', 'rabbit', 'penguin', 'turtle', 'snail', 'drunk'].concat(SELFIE_ON ? ['selfie'] : []);
  const PLAY_URL = 'https://play.google.com/store/apps/details?id=org.owntracks.android';

  const S = {
    me: load(),          // { id, token, name, birthday, avatar, avatarImg, courseId }
    runner: null,
    courses: [],
    form: null,          // 表單目前的值
    registered: false,   // 已按「繼續」、顯示 OwnTracks 卡
    view: null,
    pollT: null
  };
  function load() { try { return JSON.parse(localStorage.getItem(LS) || 'null'); } catch (e) { return null; } }
  function save() { try { localStorage.setItem(LS, JSON.stringify(S.me)); } catch (e) { /* 忽略 */ } }
  // 一次性服務：分享結束後就忘掉名字、生日、角色，下次打開是全新的空白表單
  // （分享進行中才記住，中途關掉頁面還能接回計時畫面）
  // 「這個分頁」按過繼續的分享 id：從 OwnTracks 切回來、頁面被重新載入時自動接回；
  // 從多工視窗滑掉再打開＝新的分頁，sessionStorage 是空的 → 顯示空白表單（可按「接續剛剛的設定」）
  const TAB_KEY = 'rt_tab_reg';
  const tabReg = (id) => { try { if (id) sessionStorage.setItem(TAB_KEY, id); else sessionStorage.removeItem(TAB_KEY); } catch (e) { /* 忽略 */ } };
  const tabHas = (id) => { try { return sessionStorage.getItem(TAB_KEY) === id; } catch (e) { return false; } };
  function forgetMe() {
    tabReg(null);
    S.me = null; S.runner = null;
    try { localStorage.removeItem(LS); } catch (e) { /* 忽略 */ }
    T.raw.clear(); T.cursor = 1; T.epoch = null; T.sess = null; T.dist = null; T.pts = [];
  }
  // 結束後 1 小時內繼續慢慢抓：手機佇列裡還沒送到的位置會陸續補上，距離跟著更新
  const pollMs = (r) => r.state === 'finished' ? (r.finishedAt && Date.now() - r.finishedAt < 3600e3 ? 30000 : 0) : r.state === 'cancelled' ? 0 : 10000;

  /* ───── 小工具 ───── */
  function toast(msg) {
    const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
    document.body.appendChild(t); setTimeout(() => t.remove(), 2200);
  }
  function showErr(msg) { const b = $('errBanner'); b.textContent = msg; b.hidden = !msg; if (msg) scrollTo(0, 0); }
  async function busy(btn, fn) {
    if (btn) { btn.disabled = true; btn.classList.add('busy'); }
    try { return await fn(); } catch (e) { showErr('連線失敗，請確認網路後再試一次（' + (e.message || e) + '）'); return null; }
    finally { if (btn && btn.isConnected) { btn.disabled = false; btn.classList.remove('busy'); } }
  }
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const courseById = (id) => S.courses.find((c) => c.id === id) || null;
  const gunMs = (c) => (c && c.gun ? Date.parse(c.gun) : null);
  const statusPill = (state, text) => '<span class="status sm" data-state="' + state + '"><span class="dot"></span>' + esc(text) + '</span>';
  const racePill = (state, text) => '<span id="rpill">' + statusPill(state, text) + '</span>';

  function routeSvg(course) {
    const pts = course.pts, W = 96, H = 70, pad = 8;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    const k = Math.cos(pts[0].lat * Math.PI / 180);
    pts.forEach((p) => { x0 = Math.min(x0, p.lon * k); x1 = Math.max(x1, p.lon * k); y0 = Math.min(y0, p.lat); y1 = Math.max(y1, p.lat); });
    const s = Math.min((W - 2 * pad) / (x1 - x0 || 1), (H - 2 * pad) / (y1 - y0 || 1));
    const ox = (W - (x1 - x0) * s) / 2, oy = (H - (y1 - y0) * s) / 2;
    const X = (p) => (ox + (p.lon * k - x0) * s).toFixed(1), Y = (p) => (H - oy - (p.lat - y0) * s).toFixed(1);
    const step = Math.max(1, Math.floor(pts.length / 200));
    const d = pts.filter((_, i) => i % step === 0 || i === pts.length - 1).map((p, i) => (i ? 'L' : 'M') + X(p) + ' ' + Y(p)).join('');
    const a = pts[0], b = pts[pts.length - 1];
    return '<svg viewBox="0 0 ' + W + ' ' + H + '"><path d="' + d + '" fill="none" stroke="var(--series-1)" stroke-width="2" stroke-linejoin="round"/>' +
      '<circle cx="' + X(b) + '" cy="' + Y(b) + '" r="3.5" fill="var(--text-primary)"/><circle cx="' + X(a) + '" cy="' + Y(a) + '" r="4" fill="var(--good)"/></svg>';
  }
  function courseSumHtml(c, svg) {
    const gun = gunMs(c);
    return '<div class="course-sum">' + (svg || '<svg viewBox="0 0 96 70"></svg>') + '<div class="t"><b>' + (c.official_m / 1000).toFixed(3).replace(/\.?0+$/, '') + ' km</b>' +
      (c.gain_m ? '・累積爬升約 ' + c.gain_m + ' m' : '') + '<br>' + esc(c.start) + ' → ' + esc(c.finish) +
      (gun ? '<br>開跑 ' + fmtDate(gun) + ' ' + fmtClock(gun) + (c.gun_note ? '（待官方公告）' : '') : '') + '</div></div>';
  }
  async function fillCourseSum(el, c) {
    if (!el) return;
    el.innerHTML = courseSumHtml(c);
    try { const g = await loadCourseGeo(c); if (el.isConnected) el.innerHTML = courseSumHtml(c, routeSvg(g)); } catch (e) { /* 沒圖也沒關係 */ }
  }

  /* ════════════ 首頁：名字＋生日＋頭像＋賽道 ════════════ */
  function renderForm() {
    S.view = 'form';
    stopPoll();
    const f = S.form;
    const groups = {};
    S.courses.filter((c) => !c.date || c.date >= today()).forEach((c) => {
      const key = c.event + '・' + c.date.slice(5).replace('-', '/').replace(/^0/, '');
      (groups[key] = groups[key] || []).push(c);
    });
    // 選單文字＝賽事簡稱＋里程（例：臺北馬拉松 42K、渣打馬拉松 21K），選好收起來也不會被截斷
    const courseShort = (c) => c.event.replace(/^\d{4}\s*/, '').replace('臺北公益馬拉松', '馬拉松') + ' ' + ((c.distance.match(/\d+(\.\d+)?K/) || [c.distance])[0]);
    const opts = '<option value="">不使用賽道（自由跑）</option>' + Object.keys(groups).map((g) =>
      '<optgroup label="' + esc(g) + '">' + groups[g].map((c) => '<option value="' + c.id + '"' + (c.id === f.courseId ? ' selected' : '') + '>' + esc(courseShort(c)) + '</option>').join('') + '</optgroup>').join('');

    root.innerHTML = `
  <section class="pick-hero">
    <button type="button" class="scheme-btn" data-scheme-toggle aria-label="切換深淺模式" title="切換深淺模式">${ICON('moon')}${ICON('sun')}</button>
    <h1>選擇你的跑步夥伴</h1>
    <p>左右滑動選角，開跑後會帶著牠的腳印出現在地圖上</p>
    <div class="av-wrap">
      <div class="av-rail" id="avPick" role="listbox" aria-label="頭像"></div>
      <button type="button" class="av-nav prev" id="avPrev" aria-label="上一個角色">${ICON('chevron-left')}</button>
      <button type="button" class="av-nav next" id="avNext" aria-label="下一個角色">${ICON('chevron-right')}</button>
    </div>
  </section>
  <main>
    ${S.pendingReady && S.me ? `<div class="pending-ready" id="pendingReady"><span>剛剛有一個還沒按「開始」的分享（${esc(S.me.name || '')}）</span><button class="linkbtn" type="button" id="resumeReady">接續剛剛的設定</button></div>` : ''}
    <section class="card form">
      <label for="f_name">名字 <span class="req">*</span><span class="req-msg" id="f_nameReq" hidden>必填欄位</span></label>
      <input type="text" id="f_name" maxlength="20" autocomplete="nickname" placeholder="朋友會看到的名字" value="${esc(f.name)}">
      <label for="f_bd">生日 <span class="req">*</span><span class="req-msg" id="f_bdReq" hidden>必填欄位</span></label>
      <input type="date" id="f_bd" min="1900-01-01" max="${today()}" value="${esc(f.birthday)}" class="${f.birthday ? '' : 'empty'}">
      <div class="hint-line">只用來辨識是你，不會儲存；分享進行中只能在原本這支手機接續</div>
      <label for="f_course">賽道</label>
      <select id="f_course">${opts}</select>
      <div id="courseSum"></div>
      <div id="formErr" class="err-line" hidden></div>
    </section>
    <div id="formBottom" style="display:grid;gap:12px"></div>
    <p class="terms">你的位置只會分享給拿到觀看連結的人<br>賽後可隨時停止分享，資料在分享結束 12 小時後刪除</p>
    <p class="credit">角色圖示：<a href="https://openmoji.org/" target="_blank" rel="noopener">OpenMoji</a>（<a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener">CC BY-SA 4.0</a>）</p>
  </main>`;
    renderAvatars();
    renderCourseSum();
    renderFormBottom();
    if ($('resumeReady')) $('resumeReady').onclick = () => {
      S.pendingReady = false; prefillForm(); S.registered = true; tabReg(S.me.id); renderForm();
      $('formBottom').scrollIntoView({ behavior: 'smooth', block: 'start' });
    };

    $('f_name').addEventListener('input', (e) => { f.name = e.target.value; formChanged(); });
    $('f_bd').addEventListener('change', (e) => { f.birthday = e.target.value; e.target.classList.toggle('empty', !f.birthday); formChanged(); });
    $('f_course').addEventListener('change', (e) => { f.courseId = e.target.value; renderCourseSum(); formChanged(); });
    const rail = $('avPick');
    rail.addEventListener('click', async (e) => {
      if (e.target.closest('[data-shoot]')) {
        const img = await window.Selfie.pick(sheetHost);
        if (!img) return;
        f.avatarImg = img; f.avatar = 'selfie';
        renderAvatars(); centerAvatar(false); formChanged();
        return;
      }
      const b = e.target.closest('[data-av]');
      if (b && b.dataset.av !== f.avatar) centerCard(b, true);
    });
    // 中間那張就是選到的角色
    rail.addEventListener('scroll', syncAvatar, { passive: true });
    // 左右箭頭：切到上一個／下一個角色
    // 點箭頭立刻改選取（不等捲動事件），連點時才會一張一張往下走
    const step = (d) => {
      const c = rail.children[AV_IDS.indexOf(S.form.avatar) + d];
      if (!c) return;
      S.form.avatar = c.dataset.av;
      markAvatar(); formChanged();
      centerCard(c, true);
    };
    $('avPrev').addEventListener('click', () => step(-1));
    $('avNext').addEventListener('click', () => step(1));
    requestAnimationFrame(() => centerAvatar(false));
  }
  const avCard = (id, f) => {
    const selfie = id === 'selfie';
    const pic = selfie && f.avatarImg ? avatarTag({ avatar: 'selfie', avatarImg: f.avatarImg }, 104) : avatarSvg(id, 104);
    const kind = RT.fpKind({ avatar: id });
    // 卡片只放一個腳印：單色，淺色模式黑、深色模式白；反光線挖成卡片底色
    const ink = DARK.matches ? '#fff' : '#000';
    const fp = '<img alt="" width="56" height="56" src="data:image/svg+xml;charset=utf-8,' +
      encodeURIComponent(RT.fpCard(id, 56, ink, cssVar('--surface-1'))) + '">';
    const shoot = selfie ? '<button type="button" class="av-shoot" data-shoot>' + (f.avatarImg ? '重拍' : ICON('camera') + '拍照或選照片') + '</button>' : '';
    return '<div class="av-card" role="option" data-av="' + id + '" aria-selected="false">' + pic +
      '<b>' + AVATARS[id].name + '</b><span class="av-fp" title="' + RT.FP_NAME[kind] + '">' + fp + '</span>' + shoot + '</div>';
  };
  const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  // 系統切換淺色／深色時，重畫角色卡讓腳印換色
  const DARK = { get matches() { return window.Scheme.isDark(); } };
  document.addEventListener('schemechange', () => { if ($('avPick')) { renderAvatars(); centerAvatar(false); } });
  function renderAvatars() {
    const f = S.form;
    $('avPick').innerHTML = AV_IDS.map((id) => avCard(id, f)).join('');
    markAvatar();
  }
  function markAvatar() {
    const f = S.form, i = AV_IDS.indexOf(f.avatar);
    [...$('avPick').children].forEach((c) => { const on = c.dataset.av === f.avatar; c.classList.toggle('sel', on); c.setAttribute('aria-selected', String(on)); });
    // 到頭／到底時隱藏該側箭頭
    $('avPrev').hidden = i <= 0;
    $('avNext').hidden = i >= AV_IDS.length - 1;
  }
  function centerAvatar(smooth) {
    const el = $('avPick') && $('avPick').querySelector('[data-av="' + S.form.avatar + '"]');
    if (el) centerCard(el, smooth);
  }
  // 把某張卡片捲到卡片列中間；只捲卡片列，不動整頁
  function centerCard(c, smooth) {
    const rail = $('avPick');
    rail.scrollTo({ left: c.offsetLeft - (rail.clientWidth - c.offsetWidth) / 2, behavior: smooth ? 'smooth' : 'instant' });
  }
  function syncAvatar() {
    const rail = $('avPick');
    if (!rail) return;
    const mid = rail.getBoundingClientRect().left + rail.clientWidth / 2;
    let best = null, bd = 1e9;
    for (const c of rail.children) { const r = c.getBoundingClientRect(), d = Math.abs(r.left + r.width / 2 - mid); if (d < bd) { bd = d; best = c; } }
    if (!best || best.dataset.av === S.form.avatar) return;
    S.form.avatar = best.dataset.av;
    markAvatar();
    formChanged();
  }
  function renderCourseSum() {
    const c = courseById(S.form.courseId), el = $('courseSum');
    if (!c) { el.innerHTML = '<div class="hint-line">沒有選賽道＝自由跑：按「開始」就立即計時，分享你的位置與速度</div>'; return; }
    fillCourseSum(el, c);
  }
  const formValid = () => S.form.name.trim().length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(S.form.birthday) && !(S.form.avatar === 'selfie' && !S.form.avatarImg);
  function formChanged() {
    $('formErr').hidden = true;
    if (S.registered) { S.registered = false; stopPoll(); renderFormBottom(); }
    markRequired(false);
  }
  // 必填欄位：按「繼續」時才提醒（紅字＋紅框，捲到第一個沒填的）；填好後提醒自動消失
  function markRequired(show) {
    const miss = { f_name: !S.form.name.trim(), f_bd: !/^\d{4}-\d{2}-\d{2}$/.test(S.form.birthday) };
    let first = null;
    for (const id of Object.keys(miss)) {
      const msg = $(id + 'Req'), inp = $(id);
      if (!msg || !inp) continue;
      if (!miss[id]) { msg.hidden = true; inp.classList.remove('invalid'); inp.removeAttribute('aria-invalid'); }
      else if (show) { msg.hidden = false; inp.classList.add('invalid'); inp.setAttribute('aria-invalid', 'true'); first = first || inp; }
    }
    if (first) { first.scrollIntoView({ behavior: 'smooth', block: 'center' }); first.focus({ preventScroll: true }); }
  }

  function renderFormBottom() {
    const el = $('formBottom');
    if (!S.registered) {
      el.innerHTML = '<button class="btn primary big" type="button" id="continueBtn">繼續</button>';
      $('continueBtn').onclick = (e) => doRegister(e.currentTarget);
      return;
    }
    const me = S.me;
    const masked = trackUrl(me.id, '').replace(/t=$/, 't=••••••');
    el.innerHTML = `
    <section class="card form expand">
      <h2>設定 OwnTracks <span class="muted small">（${esc(me.name)} 專屬）</span></h2>
      <ol class="steps">
        <li>還沒安裝？<a href="${PLAY_URL}" target="_blank" rel="noopener">到 Google Play 下載 OwnTracks</a></li>
        <li>先在 OwnTracks 打開 <b>Preferences → Remote Control → Allow external configuration</b><br><span class="muted small">沒打開的話，一鍵設定會出現「External configuration loading is disabled」</span></li>
        <li>按「一鍵設定」，在 OwnTracks 按匯入（Import）<br><span class="muted small">不能一鍵設定時：複製連結 → OwnTracks 設定 → 連線：模式選 <b>HTTP</b>，URL 貼上；再到 Advanced 把定位間隔（Locator interval）改 <b>10</b> 秒、打開 <b>Limit max locator frequency</b>，不然會 1～2 秒送一點、延遲越來越久</span></li>
        <li>回到 OwnTracks 主畫面，切到 <b>Move</b> 模式</li>
      </ol>
      <input type="text" readonly value="${esc(masked)}" aria-label="專屬追蹤連結（已隱藏金鑰）">
      <div class="row btns"><button class="btn primary" type="button" id="copyTrack">${ICON('copy')}複製連結</button><a class="btn" id="otOne" href="${esc(ownTracksConfigUrl(me.id, me.token, me.sess))}">${ICON('zap')}一鍵設定</a></div>
      <p class="muted small warn-line" style="margin:6px 0 0">${ICON('triangle-alert')}這是你的個人金鑰，不要分享給別人</p>
      <div class="conn" id="conn"></div>
    </section>
    <button class="btn primary big" type="button" id="startBtn" disabled>開始</button>
    <p class="muted small start-note" id="startNote">收到第一筆定位後才能按開始</p>`;
    $('copyTrack').onclick = async () => toast((await copyText(trackUrl(me.id, me.token, me.sess))) ? '已複製專屬連結' : '複製失敗，請長按選取');
    $('startBtn').onclick = (e) => doStart(e.currentTarget);
    renderConn();
    startPoll(4000);
  }
  function renderConn() {
    const el = $('conn'); if (!el) return;
    const r = S.runner;
    el.innerHTML = r && r.lastTs
      ? statusPill('live', '已收到第一筆定位') + '<span class="muted small">OwnTracks 設定成功・' + fmtAgo((Date.now() - r.lastTs) / 1000) + '</span>'
      : statusPill('lag', '尚未收到定位') + '<span class="muted small">設定好 OwnTracks 後，這裡會自動變成綠色</span>' + otHint();
    // 沒收到定位不能開始（12/9 實測：OwnTracks 沒在送點時按開始，朋友只會看到空白地圖）
    const ok = !!(r && r.lastTs), b = $('startBtn'), n = $('startNote');
    if (b && !b.classList.contains('busy')) b.disabled = !ok;
    if (n) n.hidden = ok;
  }
  // 建立分享後超過 30 秒還沒收到第一筆定位 → 教跑者自己排除
  const OT_HINT_MS = 30e3;
  function otHint() {
    const me = S.me, r = S.runner;
    if (!me || !me.regAt || (r && r.lastTs) || Date.now() - me.regAt < OT_HINT_MS) return '';
    return `<div class="ot-hint">${ICON('triangle-alert')}<div><b>還沒收到定位？依序試試：</b><ol>
      <li>打開 OwnTracks，確認右上角是 <b>Move</b> 模式</li>
      <li>在 OwnTracks 主畫面按上方的「上傳／回報位置」按鈕，手動送一次</li>
      <li>還是不行：確認 OwnTracks 已打開 Allow external configuration，回來再按一次「一鍵設定」並匯入</li></ol></div></div>`;
  }

  async function doRegister(btn) {
    const f = S.form;
    if (!formValid()) { markRequired(true); return; }
    const c = courseById(f.courseId);
    const course = c ? (await (async () => {
      const g = await loadCourseGeo(c);
      const a = g.pts[0], b = g.pts[g.pts.length - 1];
      return { id: c.id, label: courseLabel(c), start: [a.lat, a.lon], finish: [b.lat, b.lon], official_m: c.official_m, gun: gunMs(c) };
    })()) : null;
    // 帶上這支手機存的金鑰：後端靠它認出「同一支手機」，才讓你接續進行中的分享
    const token = S.me && S.me.token ? S.me.token : '';
    const j = await busy(btn, () => apiPost({ action: 'register', name: f.name.trim(), birthday: f.birthday, avatar: f.avatar, avatarImg: f.avatar === 'selfie' ? f.avatarImg : '', course, token }));
    if (!j) return;
    if (!j.ok) { const e = $('formErr'); e.textContent = errText(j.error); e.hidden = false; return; }
    showErr('');
    S.me = { id: j.id, token: j.token, sess: j.runner.sess, regAt: Date.now(), name: j.runner.name, birthday: f.birthday, avatar: f.avatar, avatarImg: f.avatar === 'selfie' ? f.avatarImg : '', courseId: f.courseId };
    save();
    S.runner = j.runner;
    if (j.resumed) { toast('你有進行中的分享，已直接接續'); renderHome(); return; }
    S.registered = true; S.pendingReady = false; tabReg(j.id);
    if ($('pendingReady')) $('pendingReady').remove();
    renderFormBottom();
    $('formBottom').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  async function doStart(btn) {
    if (!(S.runner && S.runner.lastTs)) { toast('還沒收到定位，請先完成 OwnTracks 設定'); return; }
    const j = await busy(btn, () => apiPost({ action: 'start', id: S.me.id, token: S.me.token }));
    if (!j) return;
    if (!j.ok) { showErr(errText(j.error)); return; }
    S.runner = j.runner; S.registered = false;
    renderHome();
    scrollTo(0, 0);
  }

  /* ════════════ 登入後：分享進行中 ════════════ */
  function renderHome() {
    S.view = 'home';
    const r = S.runner, me = S.me;
    const c = r.course ? courseById(r.course.id) : null;
    const st = r.state;
    const lockPill = r.mode === 'free' ? '' : st === 'waiting' ? '<span class="pill">' + ICON('lock') + '要改請按上方「取消重來」</span>' : st === 'running' ? '<span class="pill">' + ICON('lock') + '比賽中無法變更</span>' : '';
    const ended = st === 'finished' || st === 'cancelled';
    // 記住「這筆分享已結束」：下次打開直接進選角畫面，不用等後端回應
    if (!!me.ended !== ended) { me.ended = ended; save(); }
    const vurl = viewerUrl(me.id);
    root.innerHTML = `
  <main>
    <section class="card hello">
      <button type="button" class="scheme-btn" data-scheme-toggle aria-label="切換深淺模式" title="切換深淺模式">${ICON('moon')}${ICON('sun')}</button>
      <div class="who">${avatarTag(r, 44)}<div><b>嗨，${esc(r.name)}</b></div></div>
    </section>
    <div id="raceCard"></div>
    <section class="card form">
      <h2>本次賽道 ${lockPill}</h2>
      ${r.mode === 'free' ? '<div class="locked">不使用賽道（自由跑）</div><div class="hint-line">朋友會看到你的即時位置、軌跡與速度，不會有進度條與預估完賽</div>'
        : '<div class="locked">' + esc(c ? courseLabel(c) : (r.course && r.course.label) || '') + '</div><div id="homeCourseSum"></div>'}
    </section>
    <section class="card">
      <h2>① 給朋友的觀看連結</h2>
      <input type="text" readonly value="${esc(vurl)}" aria-label="觀看連結">
      <div class="row btns">
        <button class="btn primary" type="button" id="shareV">${ICON('share-2')}分享</button>
        <button class="btn" type="button" id="copyV">${ICON('copy')}複製</button>
        <a class="btn" href="${esc(vurl)}" target="_blank" rel="noopener">${ICON('eye')}預覽</a>
      </div>
      <button class="linkbtn qr-toggle" type="button" id="qrBtn" aria-expanded="false" aria-controls="qr">${ICON('qr-code')}<span>顯示 QR 碼（當面給朋友掃）</span></button>
      <div class="qr" id="qr" hidden></div>
      <div class="live-preview" id="seeNow"></div>
    </section>
    ${ended ? '' : `<section class="card">
      <h2>② OwnTracks <span class="pill" id="otPill"></span></h2>
      <details style="font-size:14px"><summary class="muted">查看我的專屬連結</summary>
        <input type="text" readonly value="${esc(trackUrl(me.id, '').replace(/t=$/, 't=••••••'))}" style="margin-top:8px">
        <div class="row btns"><button class="btn" type="button" id="copyTrack">${ICON('copy')}複製連結</button><a class="btn" href="${esc(ownTracksConfigUrl(me.id, me.token, me.sess))}">${ICON('zap')}一鍵設定</a></div>
      </details>
      <div id="otHint">${otHint()}</div>
    </section>`}
    ${ended ? '' : `<section class="card">
      <h2>${r.mode === 'free' ? '出發前檢查' : '比賽當天檢查'}</h2>
      <ul class="todo">
        <li>OwnTracks 已切到 Move 模式</li>
        <li>OwnTracks 電池設定為「不受限制」</li>
        <li>${r.mode === 'free' ? '出發前確認上方狀態是「即時」' : '到會場後確認上方狀態是「GPS 已連線」'}</li>
        <li>手機電量充足（建議帶行動電源）</li>
      </ul>
    </section>`}
  </main>`;
    if (c) fillCourseSum($('homeCourseSum'), c);
    renderQR(vurl);
    // QR 碼預設收起來（佔了將近一整個畫面）；在會場要當面給朋友掃時再打開
    $('qrBtn').onclick = (e) => {
      const b = e.currentTarget, open = $('qr').hidden;
      $('qr').hidden = !open;
      b.setAttribute('aria-expanded', String(open));
      b.querySelector('span').textContent = open ? '收起 QR 碼' : '顯示 QR 碼（當面給朋友掃）';
    };
    $('shareV').onclick = () => share({ title: r.name + '的即時位置', text: '來看' + r.name + '的即時位置！', url: vurl });
    $('copyV').onclick = async () => toast((await copyText(vurl)) ? '已複製觀看連結' : '複製失敗，請長按選取');
    // 分享結束後不顯示 OwnTracks 卡片（用不到了），所以按鈕可能不存在
    if ($('copyTrack')) $('copyTrack').onclick = async () => toast((await copyText(trackUrl(me.id, me.token, me.sess))) ? '已複製專屬連結' : '複製失敗');
    renderRaceCard();
    startPoll(pollMs(r));
  }

  function renderQR(text) {
    const el = $('qr');
    if (typeof qrcode !== 'function') { el.textContent = '（QR 碼載入失敗，請直接複製連結）'; return; }
    const q = qrcode(0, 'M'); q.addData(text); q.make();
    el.innerHTML = q.createSvgTag(5, 10);
  }
  async function share(data) {
    if (navigator.share) { try { await navigator.share(data); return; } catch (e) { if (e.name === 'AbortError') return; } }
    toast((await copyText(data.text + ' ' + data.url)) ? '已複製，可貼給朋友' : '複製失敗');
  }

  function stats(r) {
    const now = Date.now();
    const el = r.startedAt ? (r.finishedAt || now) - r.startedAt : null;
    // 與觀看頁同一套算法；位置點還沒抓到時先用伺服器的粗估
    const km = T.dist != null ? T.dist / 1000 : (r.runDist != null ? r.runDist / 1000 : 0);
    const dist = T.dist == null && r.state === 'finished' && r.reason === 'auto' && r.course ? r.course.official_m / 1000 : km;
    // 配速跟觀看頁同一套（總時間 ÷ 距離）；位置點還沒抓到時先用伺服器距離粗估
    const ps = T.pts && T.pts.length > 1 ? RT.paceStats(r, T.pts).avgPace : null;
    return { el, dist, pace: ps != null ? ps : dist > 0.05 && el ? el / 1000 / dist : null };
  }
  function liveText(r) {
    if (S.waking) return ['idle', '更新中…'];
    const age = r.lastTs ? (Date.now() - r.lastTs) / 1000 : Infinity;
    if (age < 90) return ['live', (r.state === 'waiting' ? 'GPS 已連線・' : '即時・') + fmtAgo(age)];
    if (age < 600) return ['lag', '訊號延遲・' + fmtAgo(age)];
    if (isFinite(age)) return ['lag', '最後定位 ' + fmtAgo(age)];
    return ['lag', '尚未收到定位'];
  }

  function renderRaceCard(partial) {
    const el = $('raceCard'); if (!el) return;
    const r = S.runner, s = stats(r), [ls, lt] = liveText(r);
    const statsHtml = (a) => '<div class="race-stats" id="rstats">' + a.map((x) => '<div><b>' + x[0] + '</b><span>' + x[1] + '</span></div>').join('') + '</div>';
    let h = '', see = '';
    if (r.state === 'waiting') {
      const gun = r.course && r.course.gun, now = Date.now();
      const cd = gun ? (gun > now ? fmtDur(gun - now, true) : '+' + fmtDur(now - gun, true)) : '–';
      const info = courseById(r.course && r.course.id);
      const early = gun && gun - now > 30 * 60e3;
      h = `<section class="card race wait-c">
      <div class="race-top"><b>等待起跑</b>${racePill(ls, lt)}</div>
      ${statsHtml([[cd, gun && gun < now ? '已鳴槍' : '距離鳴槍'], [gun ? fmtClock(gun) : '–', '官方鳴槍' + (info && info.gun_note ? '（暫定）' : '')], [r.batt != null ? Math.round(r.batt) + '%' : '–', '手機電量']])}
      <p class="auto-note" style="margin-top:0">${ICON('circle-check')}不用按任何按鈕：你跨過起跑線時會<b>自動開始計時</b>，分梯次起跑也以你本人跨線的時間計算。<br>在會場走動、熱身都不會算進距離。${early ? '<br>' + ICON('alarm-clock') + '鳴槍前 30 分鐘才開始偵測跨線（比賽日 ' + fmtDate(gun) + '）。' : ''}</p>
      <div class="redo"><button class="linkbtn" type="button" data-act="startedAsk">已經跨過起跑線，卻沒有開始計時？</button><br><button class="linkbtn" type="button" data-act="redo">設定有誤？取消重來</button></div>
    </section>`;
      see = '朋友目前會看到「等待起跑」和鳴槍倒數';
    } else if (r.state === 'running') {
      const free = r.mode === 'free';
      h = `<section class="card race">
      <div class="race-top"><b>${free ? '自由跑・進行中' : '比賽進行中'}</b>${racePill(ls, lt)}</div>
      ${statsHtml([[s.dist.toFixed(2), '公里'], [fmtDur(s.el), '經過時間'], [fmtPace(s.pace), '平均配速']])}
      <button class="btn finish big" type="button" data-act="finish">${ICON('flag')}${free ? '結束・停止分享' : '我完賽了・停止分享'}</button>
      <p class="auto-note">${free ? '按下「開始」的那一刻就開始計時，中途停下休息也照算，直到按「結束」。<br>忘了按結束也沒關係：超過 20 分鐘沒有新位置會自動結束。'
        : '忘了按也沒關係：抵達終點會自動標記完賽；超過 20 分鐘沒有新位置也會自動結束。'}</p>
    </section>`;
      see = free ? '朋友目前看得到你的即時位置與速度' : '朋友目前看得到你的即時位置';
    } else if (r.state === 'finished') {
      const race = r.mode === 'race' && r.startedAt;
      const auto = RT.autoEnded(r);
      const title = !r.startedAt ? '已停止分享' : auto ? RT.AUTO_END_WHY[r.reason] + '分享' : race ? '完賽！已停止分享位置' : '跑完了！已停止分享位置';
      h = `<section class="card race done">
      ${!r.startedAt ? `<div class="medal">${ICON('octagon-x')}</div>` : RT.finishBadge(r, 120, auto ? '' : race && r.course && r.course.official_m ? Math.round(r.course.official_m / 1000) + 'K' : s.dist.toFixed(s.dist < 10 ? 1 : 0) + 'K')}
      <p class="done-title">${title}</p>
      ${r.startedAt ? statsHtml([[fmtDur(s.el), race ? '完賽時間' : '總時間'], [s.dist.toFixed(2), '公里'], [fmtPace(s.pace), '平均配速']]) : ''}
      <p class="auto-note">朋友的觀看頁會${race ? '停在終點，顯示「已完賽」和成績' : '顯示「已結束」'}。手機裡還沒送出的位置會陸續補上（距離可能再增加一點）；按結束之後的位置不會被記錄。<br>${ICON('lightbulb')}記得把 OwnTracks 切回 <b>Quiet</b> 模式，比較省電。</p>
      ${r.startedAt ? '<div class="row btns"><button class="btn primary big" type="button" data-act="shareResult">分享成績</button><button class="btn big" type="button" data-act="shareImage">'+ICON('image')+'成績圖片</button></div>' : ''}
      <div class="redo redo-row">${r.reason === 'limit' ? '' : '<button class="linkbtn" type="button" data-act="resume">按錯了，恢復分享</button><span aria-hidden="true">｜</span>'}<button class="linkbtn" type="button" data-act="new">建立新的分享</button></div>
    </section>`;
      see = r.startedAt ? '朋友目前會看到「' + (race && !auto ? '已完賽 ' : '已結束 ') + fmtDur(s.el) + '」' : '朋友目前會看到「已結束」';
    } else if (r.state === 'cancelled') {
      h = `<section class="card race done">
      <div class="medal">${ICON('ban')}</div>
      <p class="done-title">已取消這次分享</p>
      <p class="auto-note" style="text-align:center">不再記錄位置。朋友的觀看頁會顯示「已取消」。</p>
      <button class="btn primary big" type="button" data-act="new">建立新的分享</button>
    </section>`;
      see = '朋友目前會看到「已取消」';
    } else { // ready：按了繼續但還沒按開始（例如重新整理頁面）
      h = `<section class="card race wait-c">
      <div class="race-top"><b>尚未開始</b>${statusPill(ls, lt)}</div>
      <p class="auto-note" style="margin-top:0">${r.lastTs ? 'OwnTracks 設定好了，可以按「開始」。' : '收到第一筆定位後才能按「開始」。'}</p>
      <button class="btn primary big" type="button" data-act="start"${r.lastTs ? '' : ' disabled'}>開始</button>
      <div class="redo"><button class="linkbtn" type="button" data-act="new">修改設定</button></div>
    </section>`;
      see = statusPill(ls, lt) + '朋友目前會看到「尚未開始」';
    }
    if (partial && $('rstats') && $('rpill')) { // 每秒更新：只換數字，不重建按鈕（避免點擊被吃掉）
      const tmp = document.createElement('div'); tmp.innerHTML = h;
      const ns = tmp.querySelector('#rstats'), np = tmp.querySelector('#rpill');
      if (ns && np) { $('rstats').innerHTML = ns.innerHTML; $('rpill').innerHTML = np.innerHTML; return; }
    }
    el.innerHTML = h;
    const sn = $('seeNow'); if (sn) sn.innerHTML = see.startsWith('<') ? see : esc(see);
    const op = $('otPill'); if (op) op.innerHTML = r.lastTs ? ICON('check') + '已收到定位' : '尚未收到定位';
  }

  /* ───── 動作 ───── */
  // 立刻向後端抓最新資料並重算距離（按鈕顯示忙碌）；失敗回傳 false
  async function refreshNow(btn) {
    if (btn.disabled) return false;
    const j = await busy(btn, () => fetchRunner());
    if (!j || !j.ok) { if (j) showErr(errText(j.error)); return false; }
    S.runner = j.runner;
    await updateDist(j.runner);
    renderRaceCard(true);
    return true;
  }
  root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'finish') finishSheet();
    else if (act === 'redo') redoSheet();
    else if (act === 'resume') changeState('resume', b);
    else if (act === 'startedAsk') startedSheet();
    else if (act === 'start') { if (!S.runner.lastTs) { toast('還沒收到定位，請先完成 OwnTracks 設定'); return; } changeState('start', b); }
    else if (act === 'new') {
      // 已結束／已取消 → 全新空白表單；還沒開始（修改設定）→ 保留剛填的內容方便修改
      if (S.runner && (S.runner.state === 'finished' || S.runner.state === 'cancelled')) forgetMe();
      prefillForm(); S.registered = false; renderForm(); scrollTo(0, 0);
    }
    else if (act === 'shareImage') {
      // 先抓最新的點：結束後每 30 秒才更新，剛按完結束時最後幾點可能還沒抓到（12/9 實測距離少 0.01）
      if (!(await refreshNow(b))) return;
      const r = S.runner, s = stats(r), c = r.course ? courseById(r.course.id) : null;
      if (!T.pts || T.pts.length < 2) { toast('位置資料還在載入，請稍候再試'); return; }
      RT.openShareImage({ runner: r, pts: T.pts, course: r.mode === 'race' ? T.geo : null, title: c ? courseLabel(c) : '', distKm: s.dist, elapsedMs: s.el, avgPace: s.pace });
    }
    else if (act === 'shareResult') {
      if (!(await refreshNow(b))) return;
      const r = S.runner, s = stats(r), c = r.course ? courseById(r.course.id) : null;
      share({ title: r.name + ' 的成績', text: r.name + (c ? ' 完成 ' + courseLabel(c) + '！成績 ' : ' 跑完了！時間 ') + fmtDur(s.el) + '，' + s.dist.toFixed(2) + ' km，平均配速 ' + fmtPace(s.pace) + '/km', url: viewerUrl(S.me.id) });
    }
  });

  async function changeState(action, btn) {
    const j = await busy(btn, () => apiPost({ action, id: S.me.id, token: S.me.token }));
    if (!j) return null;
    if (!j.ok) { showErr(errText(j.error)); return null; }
    showErr('');
    S.runner = j.runner;
    renderHome();
    return j;
  }

  function openSheet(html, bind) {
    sheetHost.innerHTML = '<div class="sheet-bg"><div class="sheet" role="dialog" aria-modal="true">' + html + '</div></div>';
    const bg = sheetHost.firstChild;
    const close = () => { sheetHost.innerHTML = ''; };
    bg.addEventListener('click', (e) => { if (e.target === bg) close(); });
    bind(bg, close);
  }
  function finishSheet() {
    const r = S.runner, s = stats(r), free = r.mode === 'free';
    openSheet(`<h3>${free ? '確定結束了嗎？' : '確定完賽了嗎？'}</h3>
      <div class="sheet-score"><span>${free ? '目前紀錄' : '完賽成績'}</span><b>${fmtDur(s.el)}</b><small>${s.dist.toFixed(2)} 公里</small></div>
      <p>按下後會停止分享位置，朋友會看到這個${free ? '紀錄' : '成績'}。按錯的話可以再恢復分享。</p>
      <button class="btn finish big" type="button" id="sOk">${free ? '確定結束' : '確定完賽'}</button>
      <button class="btn big" type="button" id="sNo">還在跑，取消</button>`, (bg, close) => {
      bg.querySelector('#sNo').onclick = close;
      bg.querySelector('#sOk').onclick = async (e) => { if (await changeState('finish', e.currentTarget)) close(); };
    });
  }
  function startedSheet() {
    openSheet(`<h3>手動開始計時？</h3>
      <p>正常情況下跨過起跑線會自動開始計時。如果你已經起跑、這裡卻還是「等待起跑」，可以手動開始。<br>
      剛才若有經過起點附近，會以<b>經過起點的時間</b>計算；否則從現在開始計時。</p>
      <button class="btn primary big" type="button" id="sGo">我已經起跑了，開始計時</button>
      <button class="btn big" type="button" id="sNo">還沒起跑，返回</button>`, (bg, close) => {
      bg.querySelector('#sNo').onclick = close;
      bg.querySelector('#sGo').onclick = async (e) => { if (await changeState('started', e.currentTarget)) close(); };
    });
  }
  function redoSheet() {
    openSheet(`<h3>設定有誤？</h3>
      <p>還沒起跑，可以重新來過。目前收到的位置紀錄會一併清除。</p>
      <button class="btn primary big" type="button" id="sRedo">重新設定</button>
      <p class="opt-note">回到首頁修改名字、生日或賽道。<br>只改賽道：觀看連結不變，朋友不用重新拿連結。<br>改了名字或生日：會產生<b>新的觀看連結</b>，要重新分享給朋友。</p>
      <button class="btn big danger" type="button" id="sCancel">取消這次分享</button>
      <p class="opt-note">直接結束，朋友會看到「已取消」，之後不再記錄位置。</p>
      <button class="btn big" type="button" id="sBack">沒事，返回</button>`, (bg, close) => {
      bg.querySelector('#sBack').onclick = close;
      bg.querySelector('#sCancel').onclick = async (e) => { if (await changeState('cancel', e.currentTarget)) close(); };
      bg.querySelector('#sRedo').onclick = async (e) => {
        const j = await busy(e.currentTarget, () => apiPost({ action: 'cancel', id: S.me.id, token: S.me.token }));
        if (!j) return;
        if (!j.ok) { showErr(errText(j.error)); return; }
        close();
        S.runner = j.runner; prefillForm(); S.registered = false; renderForm(); scrollTo(0, 0);
      };
    });
  }

  /* ───── 距離：抓位置點，用觀看頁同一套算法（common.js）計算，兩邊數字一致 ───── */
  const T = { raw: new Map(), cursor: 1, epoch: null, sess: null, geo: null, geoId: null, dist: null };
  async function fetchRunner() {
    let j = await apiGet({ r: S.me.id, after: T.cursor });
    if (j.ok && ((T.epoch != null && j.epoch !== T.epoch) || (T.sess != null && j.runner.sess !== T.sess) || j.cursor < T.cursor)) {
      T.raw.clear(); T.cursor = 1; // 試算表清理過或重新建立 → 從頭抓
      j = await apiGet({ r: S.me.id, after: 1 });
    }
    if (j.ok) { T.epoch = j.epoch; T.sess = j.runner.sess; (j.points || []).forEach((p) => T.raw.set(p.ts, p)); T.cursor = j.cursor; }
    return j;
  }
  async function updateDist(r) {
    if (!r || !r.startedAt) { T.dist = null; T.pts = []; return; }
    if (r.mode === 'race' && r.course) {
      if (T.geoId !== r.course.id) {
        T.geoId = r.course.id; T.geo = null;
        const info = courseById(r.course.id);
        if (info) { try { T.geo = await loadCourseGeo(info); } catch (e) { /* 沒賽道就用 GPS 累加 */ } }
      }
    } else { T.geo = null; T.geoId = null; }
    const out = RT.trackPoints(r, RT.cleanPoints(T.raw.values(), r.startedAt, r.finishedAt || Infinity), r.mode === 'race' ? T.geo : null);
    T.pts = out;
    T.dist = out.length ? out[out.length - 1].d : 0;
  }

  /* ───── 輪詢 ───── */
  function stopPoll() { clearTimeout(S.pollT); S.pollT = null; }
  function startPoll(ms, now) {
    stopPoll();
    if (!ms || !S.me) return;
    const tick = async () => {
      try {
        const j = S.view === 'home' ? await fetchRunner() : await apiGet({ r: S.me.id, meta: 1 });
        if (j.ok) {
          S.waking = false;
          const prev = S.runner && S.runner.state;
          S.runner = j.runner;
          if (S.view === 'home') await updateDist(j.runner);
          if (S.view === 'form') renderConn();
          else if (S.view === 'home') { if (prev !== j.runner.state) { renderHome(); return; } renderRaceCard(true); const op = $('otPill'); if (op) op.innerHTML = j.runner.lastTs ? ICON('check') + '已收到定位' : '尚未收到定位'; const oh = $('otHint'); if (oh) oh.innerHTML = otHint(); }
        }
      } catch (e) { /* 下次再試 */ }
      S.waking = false; // 抓失敗也不要一直停在「更新中…」，改回依最後定位時間顯示
      if (!document.hidden) S.pollT = setTimeout(tick, ms);
    };
    S.pollT = setTimeout(tick, now ? 0 : S.view === 'home' ? ms : 1500);
  }
  // 每秒更新計時
  setInterval(() => {
    if (S.view === 'home' && S.runner && (S.runner.state === 'running' || S.runner.state === 'waiting')) renderRaceCard(true);
    if (S.view === 'form' && S.registered) renderConn();
  }, 1000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { stopPoll(); return; }
    // 螢幕關掉期間頁面是暫停的：回來時畫面上是舊資料 → 立刻重抓，抓到前顯示「更新中…」而不是誤導的「訊號延遲」
    if (S.view === 'home' && S.runner && pollMs(S.runner)) { S.waking = true; renderRaceCard(true); startPoll(pollMs(S.runner), true); }
    if (S.view === 'form' && S.registered) startPoll(4000, true);
  });

  function blankForm() {
    S.form = { name: '', birthday: '', avatar: AV_IDS[0], avatarImg: '', courseId: '' };
  }
  function prefillForm() {
    const me = S.me || {}, r = S.runner;
    S.form = {
      name: me.name || '', birthday: me.birthday || '',
      // 存過的角色若已不在名單（舊版的狼、隱藏中的自拍），改選第一個角色
      avatar: [me.avatar, r && r.avatar].find((a) => AV_IDS.includes(a)) || AV_IDS[0], avatarImg: me.avatarImg || '',
      courseId: me.courseId != null ? me.courseId : (r && r.course ? r.course.id : '')
    };
  }

  /* ───── 讀取上次的分享（狀態＋距離），成功回傳 true ───── */
  async function loadLast() {
    const j = await apiGet({ r: S.me.id, meta: 1 });
    if (!j.ok) return false;
    S.runner = j.runner;
    if (j.runner.state !== 'ready') {
      try { const jj = await fetchRunner(); if (jj.ok) { S.runner = jj.runner; await updateDist(jj.runner); } } catch (e) { /* 先顯示狀態 */ }
    }
    return true;
  }
  /* ───── 啟動 ───── */
  (async function init() {
    if (location.protocol === 'file:') showErr('請用網址開啟本頁（直接開啟本機檔案時無法連線）');
    // 上次的分享已結束：全部忘掉，直接顯示空白的選角畫面（不必等後端）
    if (S.me && (S.me.ended || !S.me.id || !S.me.token)) forgetMe();
    try { S.courses = await loadCourses(); } catch (e) { S.courses = []; }
    prefillForm();
    if (S.me) {
      try {
        if (await loadLast()) {
          if (S.runner.state === 'ready') {
            if (tabHas(S.me.id)) { S.registered = true; renderForm(); return; }
            // 沒按開始就把頁面關掉 → 重新打開給空白表單；舊的分享 30 分鐘後會被清掉
            S.pendingReady = true; blankForm(); renderForm(); return;
          }
          renderHome(); return;
        }
        forgetMe(); prefillForm(); // 後端已刪除（結束超過 12 小時）
      } catch (e) { showErr('連線失敗，請確認網路後重新整理'); }
    }
    renderForm();
  })();
})();
