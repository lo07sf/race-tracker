/* 設定頁與觀看頁共用：後端呼叫、賽道、格式、頭像 */
(function () {
  'use strict';
  const C = window.TRACKER_CONFIG || {};

  /* ───── 後端（Apps Script） ───── */
  // POST 用 text/plain：不觸發 CORS 預檢，Apps Script 才收得到
  async function apiPost(body) {
    if (!C.EXEC_URL) throw new Error('config.js 未設定 EXEC_URL');
    const r = await fetch(C.EXEC_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) });
    return r.json();
  }
  async function apiGet(params) {
    if (!C.EXEC_URL) throw new Error('config.js 未設定 EXEC_URL');
    const q = new URLSearchParams(params);
    q.set('_', Date.now());
    const r = await fetch(C.EXEC_URL + (C.EXEC_URL.includes('?') ? '&' : '?') + q, { cache: 'no-store' });
    return r.json();
  }
  const ERR = {
    bad_name: '名字請填 1～20 個字', bad_name_char: '名字開頭不能是 = + - @ 這幾個符號',bad_birthday: '生日格式不正確', bad_avatar: '頭像格式不正確或檔案太大',
    bad_course: '賽道資料不正確', unauthorized: '金鑰不符，請重新設定', not_found: '找不到這位跑者（分享結束超過 12 小時已被刪除）',
    bad_state: '目前狀態不能這樣操作', busy: '伺服器忙碌，請再試一次',
    in_use: '這個名字＋生日的分享正在另一支手機上進行中，只能在原本那支手機操作（或等它結束後再建立）'
  };
  const errText = (code) => ERR[code] || ('發生錯誤：' + (code || '未知'));

  /* ───── 地理 ───── */
  const R = 6371000, rad = (x) => x * Math.PI / 180;
  function hav(a, b) {
    const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
  }
  // scale：把量測長度縮放成官方距離（手繪 GPX 與官方丈量會有差）
  function buildCourse(pts, scale) {
    let d = 0;
    const k = scale || 1;
    const out = pts.map((p, i) => { if (i) d += hav(pts[i - 1], p) * k; return { lat: p.lat, lon: p.lon, ele: p.ele, d }; });
    return { pts: out, total: d, hasEle: out.filter((p) => p.ele != null).length > out.length * 0.8 };
  }
  function parseGPX(text) {
    const xml = new DOMParser().parseFromString(text, 'application/xml');
    let nodes = xml.getElementsByTagName('trkpt');
    if (!nodes.length) nodes = xml.getElementsByTagName('rtept');
    const pts = [];
    for (const n of nodes) {
      const e = n.getElementsByTagName('ele')[0];
      pts.push({ lat: +n.getAttribute('lat'), lon: +n.getAttribute('lon'), ele: e ? +e.textContent : null });
    }
    if (pts.length < 2) throw new Error('GPX 內沒有路線點');
    return pts;
  }

  /* ───── 距離算法（觀看頁與設定頁共用，兩邊數字一致） ───── */
  const MAX_ACC_M = 50, MAX_SPEED_MS = 9, OFF_COURSE_M = 150;
  // 把位置投影到賽道上，只在 [fromD, toD] 範圍內找，避免折返路段誤判
  function project(course, p, fromD, toD) {
    const cp = course.pts, kx = Math.cos(rad(p.lat)) * R * Math.PI / 180, ky = R * Math.PI / 180;
    let best = null;
    for (let i = 0; i < cp.length - 1; i++) {
      const a = cp[i], b = cp[i + 1];
      if (b.d < fromD || a.d > toD) continue;
      const ax = (a.lon - p.lon) * kx, ay = (a.lat - p.lat) * ky, bx = (b.lon - p.lon) * kx, by = (b.lat - p.lat) * ky;
      const vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy;
      const t = Math.max(0, Math.min(1, L2 ? -(ax * vx + ay * vy) / L2 : 0));
      const x = ax + vx * t, y = ay + vy * t, off = Math.sqrt(x * x + y * y);
      if (!best || off < best.off) best = { off, d: a.d + (b.d - a.d) * t };
    }
    return best;
  }
  function courseAt(course, d) {
    const cp = course.pts;
    let lo = 0, hi = cp.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cp[m].d <= d) lo = m; else hi = m; }
    const a = cp[lo], b = cp[hi], t = b.d > a.d ? Math.max(0, Math.min(1, (d - a.d) / (b.d - a.d))) : 0;
    return { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t, ele: a.ele == null || b.ele == null ? null : a.ele + (b.ele - a.ele) * t, i: lo };
  }
  // 賽道上收不到 GPS 的路段（courses.json 的 tunnels，公尺）：d 在 [from - pad, to + pad] 內 → 回傳該路段
  function tunnelAt(course, d, pad) {
    const k = pad || 0;
    return (course && course.tunnels || []).find((t) => d >= t.from - k && d <= t.to + k) || null;
  }
  // 去掉精度差、瞬移的飄點
  function cleanPoints(points, from, to) {
    const pts = Array.from(points).filter((p) => p && isFinite(p.lat) && isFinite(p.lon) && p.ts >= from && p.ts <= to).sort((a, b) => a.ts - b.ts);
    const out = [];
    for (const p of pts) {
      if (p.acc != null && p.acc > MAX_ACC_M) continue;
      const prev = out[out.length - 1];
      if (prev) { const dt = (p.ts - prev.ts) / 1000; if (dt <= 0 || hav(prev, p) / dt > MAX_SPEED_MS) continue; }
      out.push(p);
    }
    return out;
  }
  // 每一點的累計距離：有賽道 → 貼合賽道；沒賽道（自由跑）→ GPS 累加，原地抖動不計
  function trackPoints(runner, clean, course) {
    const out = [];
    const gun = runner && runner.course && runner.course.gun;
    let prog = 0, progTs = 0, anchor = null;
    clean.forEach((p, i) => {
      if (course) {
        if (i === 0) {
          // 手動補按「已起跑」時，第一點可能已經在賽道中段 → 依鳴槍後經過時間放寬搜尋範圍
          const reach = gun && p.ts > gun ? (p.ts - gun) / 1000 * MAX_SPEED_MS + 1500 : 1500;
          const q = project(course, p, 0, Math.max(1500, reach));
          prog = q && q.off < OFF_COURSE_M ? q.d : 0;
          progTs = p.ts;
        } else {
          const prev = clean[i - 1], before = prog;
          // 搜尋範圍＝這段時間最多跑多遠；在隧道附近時從「最後一次真的前進」起算（中間的飄點都被丟掉了）
          const near = tunnelAt(course, prog, 100);
          const dt = (p.ts - (near ? progTs : prev.ts)) / 1000;
          const q = project(course, p, prog - 100, prog + Math.max(300, dt * MAX_SPEED_MS + 100));
          // 隧道裡收不到 GPS：落在隧道路段、或在隧道附近偏離賽道的點多半是飄點 → 都不算，出隧道的點進來再一次補上
          if (q && q.off < OFF_COURSE_M) { if (!tunnelAt(course, q.d)) prog = Math.max(prog, q.d); }
          else if (!near) prog += hav(prev, p);
          if (prog > before) progTs = p.ts;
        }
        prog = Math.min(prog, course.total);
      } else {
        if (!anchor) anchor = p;
        const dd = hav(anchor, p);
        if (dd > 4) { prog += dd; anchor = p; }
      }
      const ele = course && course.hasEle ? courseAt(course, prog).ele : (p.alt != null ? p.alt : null);
      out.push({ ts: p.ts, lat: p.lat, lon: p.lon, d: prog, ele, batt: p.batt });
    });
    // 自動完賽＝已抵達終點：距離以全程計
    if (course && runner && runner.state === 'finished' && runner.reason === 'auto' && out.length) out[out.length - 1].d = course.total;
    return out;
  }
  // 被系統自動結束（20 分鐘沒新位置／超過 6 小時上限）→ 不算完賽，不顯示「完賽！」和獎牌距離
  const autoEnded = (r) => !!r && (r.reason === 'timeout' || r.reason === 'limit');
  const AUTO_END_WHY = { timeout: '超過 20 分鐘沒有新位置，自動結束', limit: '超過 6 小時，自動結束' };
  // 移動時間與平均配速（觀看頁、設定頁、成績圖片共用，數字才會一致）
  // 平均配速＝總時間 ÷ 距離，停下休息的時間照算（使用者決定，12/9）；移動時間只拿來顯示「停下 X 分」
  const MOVING_MS = 0.6; // 低於這個速度（約 28 分/公里）視為停下
  function paceStats(runner, out) {
    let movingMs = 0;
    for (let i = 1; i < out.length; i++) {
      const dt = out[i].ts - out[i - 1].ts;
      if (dt > 0 && dt < 120e3 && (out[i].d - out[i - 1].d) / (dt / 1000) >= MOVING_MS) movingMs += dt;
    }
    const last = out[out.length - 1], t0 = runner.startedAt;
    const totalMs = last ? (runner.finishedAt || last.ts) - t0 : 0;
    const avgPace = last && last.d > 50 && totalMs > 0 ? (totalMs / 1000) / (last.d / 1000) : null;
    return { movingMs, avgPace };
  }

  /* ───── 賽道清單 ───── */
  let coursesP = null;
  function loadCourses() {
    if (!coursesP) coursesP = fetch('course/courses.json', { cache: 'no-cache' }).then((r) => r.json()).then((j) => j.courses || []);
    return coursesP;
  }
  const gpxCache = {};
  async function loadCourseGeo(info) {
    if (!gpxCache[info.id]) {
      gpxCache[info.id] = fetch(info.file, { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); }).then(parseGPX);
    }
    const pts = await gpxCache[info.id];
    const raw = buildCourse(pts);
    const c = buildCourse(pts, info.official_m ? info.official_m / raw.total : 1);
    c.tunnels = Array.isArray(info.tunnels) ? info.tunnels.filter((t) => t && t.to > t.from) : [];
    return c;
  }
  function courseLabel(c) {
    const short = { '全程馬拉松 42K': '全程 42K', '半程馬拉松 21K': '半程 21K', '挑戰組 12K': '挑戰組 12K' }[c.distance] || c.distance;
    return c.event + '・' + short;
  }

  /* ───── 格式 ───── */
  function fmtPace(sec) {
    if (sec == null || !isFinite(sec)) return '–';
    const s = Math.round(sec);
    return Math.floor(s / 60) + '′' + String(s % 60).padStart(2, '0') + '″';
  }
  function fmtDur(ms, pad) {
    if (ms == null || !isFinite(ms) || ms < 0) return '–';
    const s = Math.floor(ms / 1000);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return (h || pad ? (pad ? String(h).padStart(2, '0') : h) + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0');
  }
  const fmtClock = (ts) => new Date(ts).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false });
  const fmtClockS = (ts) => new Date(ts).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  const fmtDate = (ts) => { const d = new Date(ts); return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate(); };
  function fmtAgo(sec) {
    if (sec < 60) return Math.max(0, Math.round(sec)) + ' 秒前';
    if (sec < 3600) return Math.round(sec / 60) + ' 分鐘前';
    return Math.round(sec / 3600) + ' 小時前';
  }
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* 腳印：依頭像換腳印種類；每個圖示是一對左右腳，朝 +x（行進方向） */
  const FP_KIND = { cheetah: 'cat', tiger: 'cat', cat: 'cat', corgi: 'dog', wolf: 'hoof', horse: 'hoof', antelope: 'hoof', turtle: 'turtle', snail: 'slime', rabbit: 'rabbit', penguin: 'penguin', drunk: 'drunk' };
  const fpKind = (r) => FP_KIND[r && r.avatar] || 'shoe';
  const FP_NAME = { cat: '貓科腳印', dog: '狗狗腳印', wolf: '犬科腳印', hoof: '蹄印', turtle: '烏龜爪印', slime: '蝸牛滑液痕', rabbit: '兔子腳印', penguin: '企鵝蹼印', drunk: '醉步鞋印', shoe: '鞋印' };
  /* 地圖腳印：直接沿用角色卡的造型（FP_CARD），縮小、腳尖轉向行進方向（+x），左右腳成一對
     color＝腳印顏色（淺色模式黑、深色模式白），edge＝挖空的反光線顏色 */
  // 步態（左腳在上＝行進方向的左側）[x, y, 腳尖偏轉角度]
  //   企鵝：外八、左右分得很開，一搖一擺；醉漢：左右腳交叉（左腳踩到右邊、右腳踩到左邊）、腳尖往內歪
  const GAIT = { penguin: [[9, 5, -28], [27, 21, 28]], drunk: [[8, 19, -22], [27, 6.5, 30]] };
  const FP_SCALE = { rabbit: .27, penguin: .27, turtle: .23, drunk: .25, shoe: .24 };
  function fpSvg(kind, color, edge, w, h) {
    const head = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 36 26">`;
    // 蝸牛沒有腳：圖例用一小段滑液痕（地圖上是整條波浪線，見 app.js）
    if (kind === 'slime') return head +
      `<path d="M3 16 C9 8 14 20 20 13 C25 8 29 10 33 9" fill="none" stroke="${color}" stroke-opacity=".6" stroke-width="5" stroke-linecap="round"/>` +
      `<path d="M8 12.5 C10 10.5 12 11.5 13.5 13" fill="none" stroke="${edge}" stroke-opacity=".85" stroke-width="1.3" stroke-linecap="round"/></svg>`;
    const shape = FP_CARD[kind === 'drunk' ? 'shoe' : kind](color, edge);
    const s = FP_SCALE[kind] || .24;
    const [L, R] = GAIT[kind] || [[9, 7.5, 0], [27, 18.5, 0]];
    // 卡片造型腳尖朝上：轉 90° 讓腳尖朝 +x；右腳左右鏡像
    const one = ([x, y, r], mirror) => `<g transform="translate(${x} ${y}) rotate(${90 + r}) scale(${mirror ? -s : s} ${s}) translate(-36 -36)">${shape}</g>`;
    return head + `<g fill="${color}" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">` +
      one(L, false) + one(R, true) + '</g></svg>';
  }
  /* 角色卡用的單一腳印：仿 OpenMoji 造型（72×72、圓角收邊），腳尖朝上
     單色：ink＝腳印顏色（淺色模式黑、深色模式白），cut＝挖空的反光線用卡片底色 */
  const FP_CARD = {
    dog: (ink) => [[20, 34, -28], [30, 24, -9], [42, 24, 9], [52, 34, 28]].map(([x, y, a]) =>
        `<path d="M${x - 2.4} ${y - 5} L${x} ${y - 11.5} L${x + 2.4} ${y - 5} Z" transform="rotate(${a} ${x} ${y})"/>` +
        `<ellipse cx="${x}" cy="${y}" rx="5.2" ry="6.8" transform="rotate(${a} ${x} ${y})"/>`).join('') +
      '<path d="M36 61 C26 61 21 55 22.5 48 C24 41 30 37.5 36 37.5 C42 37.5 48 41 49.5 48 C51 55 46 61 36 61 Z"/>',
    cat: () => [[20.5, 35], [30, 25], [42, 25], [51.5, 35]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="5.6"/>`).join('') +
      '<path d="M23.5 50 C23.5 41.5 30 38.5 36 38.5 C42 38.5 48.5 41.5 48.5 50 C48.5 55.5 45 59 41.5 57.8 C39.5 57.2 38 59 36 59 C34 59 32.5 57.2 30.5 57.8 C27 59 23.5 55.5 23.5 50 Z"/>',
    // 烏龜：寬扁的腳掌，前緣四根短爪
    turtle: () => [-38, -13, 13, 38].map((a) => `<path d="M33.8 38 L36 25 L38.2 38 Z" transform="rotate(${a} 36 50)"/>`).join('') +
      '<ellipse cx="36" cy="49" rx="15" ry="11.5"/>',
    // 馬／斑馬：U 形蹄＋三角形蹄叉
    hoof: () => '<path d="M20.5 59 C15 40 18.5 12 36 11 C53.5 12 57 40 51.5 59 L43.5 59 C45.5 42 44.5 21.5 36 21.5 C27.5 21.5 26.5 42 28.5 59 Z"/>' +
      '<path d="M36 29 L29.5 51 C33 49 39 49 42.5 51 Z"/>',
    // 蝸牛：一條寬而平緩的滑液痕，挖兩道反光，旁邊兩顆小水珠
    slime: (ink, cut) => {
      const d = 'M36 62 C27 52 45 44 36 35 C28 27 44 20 36 11';
      return `<path d="${d}" fill="none" stroke="${ink}" stroke-width="16"/>` +
        `<path d="M32.5 52 C31.5 49 33 46.5 35.5 44" fill="none" stroke="${cut}" stroke-width="2.6"/>` +
        `<path d="M33 27 C32.5 24 33.5 21 36 18.5" fill="none" stroke="${cut}" stroke-width="2.6"/>` +
        '<circle cx="54" cy="58" r="3.6"/><circle cx="19" cy="22" r="2.6"/>';
    },
    // 兔子：長形後腳掌＋前緣四顆小趾
    // 兔子：長形後腳掌，上方四顆小趾和腳掌分開
    rabbit: () => [[24.5, 18], [31.5, 12.5], [40.5, 12.5], [47.5, 18]].map(([x, y]) => `<ellipse cx="${x}" cy="${y}" rx="3.6" ry="4.6"/>`).join('') +
      '<path d="M36 25 C44.5 25 47 33 46.5 42 C46 54 42.5 64 36 64 C29.5 64 26 54 25.5 42 C25 33 27.5 25 36 25 Z"/>',
    // 企鵝：三趾蹼足，趾尖有短爪
    penguin: () => '<path d="M36 58 L19 22 Q29 31 36 13 Q43 31 53 22 Z"/>' +
      '<path d="M19 22 L16.5 16.5 M36 13 L36 7 M53 22 L55.5 16.5" fill="none" stroke-width="3.2"/>' +
      '<ellipse cx="36" cy="55" rx="6" ry="5"/>',
    shoe: () => '<path d="M36 8 C45 8 49 16 48.5 25 C48 33 44 39 36 39 C28 39 24 33 23.5 25 C23 16 27 8 36 8 Z"/>' +
      '<ellipse cx="36" cy="54" rx="9" ry="9.5"/>'
  };
  // 回傳整個 <svg>
  function fpCard(avatarId, size, ink, cut) {
    const kind = fpKind({ avatar: avatarId }) === 'drunk' ? 'shoe' : fpKind({ avatar: avatarId });
    // 兔子、企鵝的腳印本身較細長，放大一點才跟其他角色一樣醒目
    const fit = kind === 'rabbit' || kind === 'penguin' ? 'translate(0 0) scale(1)' : 'translate(6 6) scale(.8333)';
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 72 72">` +
      `<g transform="${fit}" fill="${ink}" stroke="${ink}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">` +
      FP_CARD[kind](ink, cut) + '</g></svg>';
  }

  /* ───── 頭像：自拍用上傳的圖，其他用內建 SVG ───── */
  function avatarTag(runner, size) {
    if (runner && runner.avatar === 'selfie' && runner.avatarImg) {
      return '<img alt="" width="' + size + '" height="' + size + '" style="display:block;border-radius:50%;object-fit:cover" src="' + esc(runner.avatarImg) + '">';
    }
    const id = runner && window.AVATARS && AVATARS[runner.avatar] && runner.avatar !== 'selfie' ? runner.avatar : 'turtle';
    return avatarImg(id, size);
  }

  /* ───── 完賽徽章：角色頭像＋胸前一面獎牌（OpenMoji 風：粗黑線、平塗）
     label＝牌面文字（42K、5.2K…）；不給 label 就只有頭像（例如逾時自動結束） ───── */
  const medalSvg = (t) => '<svg class="medal-svg" viewBox="0 0 72 72" aria-hidden="true"><g stroke="#000" stroke-width="2.5" stroke-linejoin="round">' +
    '<path d="M18 2h12l12 30-10 3z" fill="#61b2e4"/><path d="M54 2H42L30 32l10 3z" fill="#d22f27"/>' +
    '<circle cx="36" cy="50" r="19" fill="#fcea2b"/><circle cx="36" cy="50" r="13.5" fill="none" stroke-width="1.6"/></g>' +
    '<text x="36" y="55" text-anchor="middle" font-size="' + (t.length > 3 ? 11 : t.length > 2 ? 13 : 15) + '" font-weight="700" fill="#000">' + esc(t) + '</text></svg>';
  const finishBadge = (runner, size, label) => '<div class="finish-badge' + (label ? '' : ' no-medal') + '" style="--fb:' + size + 'px"><div class="av-ring">' +
    avatarTag(runner, size) + '</div>' + (label ? medalSvg(label) : '') + '</div>';

  /* ───── 網址 ───── */
  function siteBase() { return location.href.replace(/[?#].*$/, '').replace(/[^/]*$/, ''); }
  const viewerUrl = (id) => siteBase() + '?r=' + encodeURIComponent(id);
  // s＝第幾次分享：後端不讀它，只是讓每次分享的網址都不一樣。
  // 12/9 實測：同名同生日重建分享 → 網址完全相同，重新匯入後 OwnTracks 遲遲不送點；換成新網址 10 秒內就送了
  const trackUrl = (id, token, sess) => C.EXEC_URL + '?u=' + encodeURIComponent(id) + '&t=' + encodeURIComponent(token) + (sess ? '&s=' + encodeURIComponent(sess) : '');
  // OwnTracks 一鍵匯入設定（Android：owntracks:///config?inline=base64）
  function ownTracksConfigUrl(id, token, sess) {
    const cfg = {
      _type: 'configuration', mode: 3, url: trackUrl(id, token, sess), auth: false,
      deviceId: 'phone', tid: 'me', monitoring: 2,
      moveModeLocatorInterval: 10, locatorInterval: 10, locatorDisplacement: 0,
      // 「Limit max locator frequency」：沒開的話 Android 會 1～2 秒就給一點，後端（每點約 3 秒）消化不完、越積越多
      pegLocatorFastestIntervalToInterval: true
    };
    const b64 = btoa(unescape(encodeURIComponent(JSON.stringify(cfg))));
    return 'owntracks:///config?inline=' + encodeURIComponent(b64);
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) { /* 舊瀏覽器 */ }
    const t = document.createElement('textarea');
    t.value = text; t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.appendChild(t); t.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch (e) { /* 忽略 */ }
    t.remove(); return ok;
  }

  window.RT = {
    C, apiPost, apiGet, errText, hav, buildCourse, project, courseAt, tunnelAt, cleanPoints, trackPoints, paceStats, autoEnded, AUTO_END_WHY, parseGPX, loadCourses, loadCourseGeo, courseLabel,
    fmtPace, fmtDur, fmtClock, fmtClockS, fmtDate, fmtAgo, esc, avatarTag, finishBadge, fpKind, fpSvg, fpCard, FP_NAME, siteBase, viewerUrl, trackUrl, ownTracksConfigUrl, copyText
  };
})();
