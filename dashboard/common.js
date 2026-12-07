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
    bad_name: '名字請填 1～20 個字', bad_birthday: '生日格式不正確', bad_avatar: '頭像格式不正確或檔案太大',
    bad_course: '賽道資料不正確', unauthorized: '金鑰不符，請重新設定', not_found: '找不到這位跑者（可能已超過 3 天被刪除）',
    bad_state: '目前狀態不能這樣操作', busy: '伺服器忙碌，請再試一次'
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
    let prog = 0, anchor = null;
    clean.forEach((p, i) => {
      if (course) {
        if (i === 0) {
          // 手動補按「已起跑」時，第一點可能已經在賽道中段 → 依鳴槍後經過時間放寬搜尋範圍
          const reach = gun && p.ts > gun ? (p.ts - gun) / 1000 * MAX_SPEED_MS + 1500 : 1500;
          const q = project(course, p, 0, Math.max(1500, reach));
          prog = q && q.off < OFF_COURSE_M ? q.d : 0;
        } else {
          const prev = clean[i - 1], dt = (p.ts - prev.ts) / 1000;
          const q = project(course, p, prog - 100, prog + Math.max(300, dt * MAX_SPEED_MS + 100));
          if (q && q.off < OFF_COURSE_M) prog = Math.max(prog, q.d); else prog += hav(prev, p);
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
    return buildCourse(pts, info.official_m ? info.official_m / raw.total : 1);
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

  /* ───── 頭像：自拍用上傳的圖，其他用內建 SVG ───── */
  function avatarTag(runner, size) {
    if (runner && runner.avatar === 'selfie' && runner.avatarImg) {
      return '<img alt="" width="' + size + '" height="' + size + '" style="display:block;border-radius:50%;object-fit:cover" src="' + esc(runner.avatarImg) + '">';
    }
    const id = runner && window.AVATARS && AVATARS[runner.avatar] && runner.avatar !== 'selfie' ? runner.avatar : 'turtle';
    return avatarImg(id, size);
  }

  /* ───── 網址 ───── */
  function siteBase() { return location.href.replace(/[?#].*$/, '').replace(/[^/]*$/, ''); }
  const viewerUrl = (id) => siteBase() + '?r=' + encodeURIComponent(id);
  const trackUrl = (id, token) => C.EXEC_URL + '?u=' + encodeURIComponent(id) + '&t=' + encodeURIComponent(token);
  // OwnTracks 一鍵匯入設定（Android：owntracks:///config?inline=base64）
  function ownTracksConfigUrl(id, token) {
    const cfg = {
      _type: 'configuration', mode: 3, url: trackUrl(id, token), auth: false,
      deviceId: 'phone', tid: 'me', monitoring: 2,
      moveModeLocatorInterval: 10, locatorInterval: 10, locatorDisplacement: 0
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
    C, apiPost, apiGet, errText, hav, buildCourse, project, courseAt, cleanPoints, trackPoints, parseGPX, loadCourses, loadCourseGeo, courseLabel,
    fmtPace, fmtDur, fmtClock, fmtClockS, fmtDate, fmtAgo, esc, avatarTag, siteBase, viewerUrl, trackUrl, ownTracksConfigUrl, copyText
  };
})();
