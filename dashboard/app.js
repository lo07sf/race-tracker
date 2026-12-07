/* 觀看頁（朋友用）
 * 網址：index.html?r=跑者編號      示範：index.html?demo=1
 */
(function () {
  'use strict';

  const { C, apiGet, errText, hav, loadCourses, loadCourseGeo, courseLabel, fmtPace, fmtDur, fmtClock, fmtAgo, esc, avatarTag } = window.RT;
  const qs = new URLSearchParams(location.search);
  const DEMO = qs.has('demo');
  const RID = (qs.get('r') || '').trim();
  if (!RID && !DEMO) { location.replace('setup.html'); return; }

  const POLL_MS = Math.max(5, C.POLL_SEC || 10) * 1000;
  const MAX_ACC_M = 50, MAX_SPEED_MS = 9, OFF_COURSE_M = 150;
  const LIVE_SEC = 90, STALE_SEC = 600;
  const MOVING_MS = 0.6;  // 低於這個速度（約 28 分/公里）視為停下（等紅燈、補給）

  const $ = (id) => document.getElementById(id);
  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;

  const state = {
    runner: null, info: null, course: null, courseId: null,
    raw: new Map(), cursor: 1, epoch: null, sess: null,
    d: null, lastOk: 0, err: null, fatal: null, follow: true, fitted: false, kind: null
  };

  /* ───────── 賽道投影 ───────── */
  const rad = (x) => x * Math.PI / 180;
  function project(course, p, fromD, toD) {
    const cp = course.pts;
    const kx = Math.cos(rad(p.lat)) * 6371000 * Math.PI / 180, ky = 6371000 * Math.PI / 180;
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

  /* ───────── 資料整理 ───────── */
  function cleanPoints(from, to) {
    const pts = Array.from(state.raw.values()).filter((p) => p.ts >= from && p.ts <= to).sort((a, b) => a.ts - b.ts);
    const out = [];
    for (const p of pts) {
      if (p.acc != null && p.acc > MAX_ACC_M) continue;
      const prev = out[out.length - 1];
      if (prev) { const dt = (p.ts - prev.ts) / 1000; if (dt <= 0 || hav(prev, p) / dt > MAX_SPEED_MS) continue; }
      out.push(p);
    }
    return out;
  }

  function derive() {
    const r = state.runner;
    if (!r) return null;
    const allClean = cleanPoints(0, Infinity);
    const latest = allClean[allClean.length - 1] || null;
    const battPt = [...allClean].reverse().find((o) => o.batt != null);
    const batt = battPt ? battPt.batt : (r.batt != null ? r.batt : null);
    if (!r.startedAt) return { latest, batt, pts: [] };

    const endTs = r.finishedAt || Infinity;
    const clean = cleanPoints(r.startedAt, endTs);
    const course = state.course;
    const out = [];
    let prog = 0, anchor = null;
    clean.forEach((p, i) => {
      if (course) {
        if (i === 0) { const q = project(course, p, 0, 1500); prog = q && q.off < OFF_COURSE_M ? q.d : 0; }
        else {
          const prev = clean[i - 1], dt = (p.ts - prev.ts) / 1000;
          const q = project(course, p, prog - 100, prog + Math.max(300, dt * MAX_SPEED_MS + 100));
          if (q && q.off < OFF_COURSE_M) prog = Math.max(prog, q.d); else prog += hav(prev, p);
        }
        prog = Math.min(prog, course.total);
      } else {
        if (!anchor) anchor = p;
        const dd = hav(anchor, p);
        if (dd > 4) { prog += dd; anchor = p; } // 原地抖動不計
      }
      const ele = course && course.hasEle ? courseAt(course, prog).ele : (p.alt != null ? p.alt : null);
      out.push({ ts: p.ts, lat: p.lat, lon: p.lon, d: prog, ele, batt: p.batt });
    });
    // 自動完賽 = 已抵達終點：距離以全程計
    if (course && r.state === 'finished' && r.reason === 'auto' && out.length) out[out.length - 1].d = course.total;

    if (!(course && course.hasEle)) { // GPS 高度雜訊大 → 移動平均
      const src = out.map((o) => o.ele);
      out.forEach((o, i) => { let s = 0, n = 0; for (let j = Math.max(0, i - 6); j <= Math.min(out.length - 1, i + 6); j++) if (src[j] != null) { s += src[j]; n++; } o.ele = n ? s / n : null; });
    }
    if (!out.length) return { latest, batt, pts: [] };

    const t0 = r.startedAt, last = out[out.length - 1];
    let movingMs = 0;
    for (let i = 1; i < out.length; i++) {
      const dt = out[i].ts - out[i - 1].ts;
      if (dt > 0 && dt < 120e3 && (out[i].d - out[i - 1].d) / (dt / 1000) >= MOVING_MS) movingMs += dt;
    }
    const totalMs = (r.finishedAt || last.ts) - t0;
    const avgPace = last.d > 50 ? ((r.mode === 'free' ? movingMs : last.ts - t0) / 1000) / (last.d / 1000) : null;

    function paceAt(i, win) {
      const p = out[i];
      let j = i;
      while (j > 0 && p.ts - out[j].ts < win * 1000) j--;
      const dt = (p.ts - out[j].ts) / 1000, dd = p.d - out[j].d;
      if (dt < 20) return undefined;
      if (dd < 20) return null;
      const pc = dt / (dd / 1000);
      return pc > 1200 ? null : pc;
    }
    const curPace = paceAt(out.length - 1, 60);
    const curSpeed = curPace ? 3600 / curPace : (curPace === null ? 0 : null);

    const splits = [];
    let k = 1, prevT = t0;
    for (let i = 1; i < out.length && k * 1000 <= last.d; i++) {
      const a = out[i - 1], b = out[i];
      while (k * 1000 <= b.d && k * 1000 > a.d) {
        const t = a.ts + (b.ts - a.ts) * ((k * 1000 - a.d) / (b.d - a.d));
        splits.push({ km: k, pace: (t - prevT) / 1000, cum: t - t0 });
        prevT = t; k++;
      }
    }
    const partial = last.d - (k - 1) * 1000;
    if (partial > 50 && r.state !== 'finished') splits.push({ km: (k - 1) + partial / 1000, pace: ((last.ts - prevT) / 1000) / (partial / 1000), cum: last.ts - t0, partial: true });
    const full = splits.filter((s) => !s.partial);
    const fastest = full.length ? full.reduce((m, s) => (s.pace < m.pace ? s : m)) : null;

    let eta = null;
    const total = course ? course.total : null;
    if (total && avgPace && r.state === 'running') {
      const remainSec = ((total - last.d) / 1000) * avgPace;
      eta = { clock: last.ts + remainSec * 1000, finishMs: last.ts - t0 + remainSec * 1000 };
    }

    const step = Math.max(1, Math.floor(out.length / 300));
    const paceSeries = [];
    for (let i = 0; i < out.length; i += step) {
      const pc = paceAt(i, 60);
      paceSeries.push({ x: out[i].d / 1000, y: pc == null ? null : Math.min(Math.max(pc, 150), 900), ts: out[i].ts });
    }
    let eleSeries;
    if (course && course.hasEle) {
      const cs = Math.max(1, Math.floor(course.pts.length / 400));
      eleSeries = course.pts.filter((_, i) => i % cs === 0 || i === course.pts.length - 1).map((p) => ({ x: p.d / 1000, y: p.ele }));
    } else eleSeries = out.filter((_, i) => i % step === 0 || i === out.length - 1).map((p) => ({ x: p.d / 1000, y: p.ele, ts: p.ts }));

    let gain = 0;
    for (let i = 1; i < eleSeries.length; i++) if (eleSeries[i].y != null && eleSeries[i - 1].y != null && eleSeries[i].y > eleSeries[i - 1].y) gain += eleSeries[i].y - eleSeries[i - 1].y;

    return { latest, pts: out, last, totalMs, movingMs, avgPace, curPace, curSpeed, splits, fastest, eta, paceSeries, eleSeries, gain, batt };
  }

  /* ───────── 地圖（MapLibre + OpenFreeMap） ───────── */
  let map, mapReady = false, runnerMk = null, finishMk = null;
  const line = (c) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: c }, properties: {} });
  const EMPTY = { type: 'FeatureCollection', features: [] };

  function initMap() {
    map = new maplibregl.Map({
      container: 'map', style: 'https://tiles.openfreemap.org/styles/' + (dark ? 'dark' : 'positron'),
      center: [121.5436, 25.0408], zoom: 12, attributionControl: false, dragRotate: false, pitchWithRotate: false
    });
    map.touchZoomRotate.disableRotation();
    map.on('load', () => {
      for (const l of map.getStyle().layers) {
        if (l.type === 'symbol' && map.getLayoutProperty(l.id, 'text-field')) map.setLayoutProperty(l.id, 'text-field', ['coalesce', ['get', 'name:zh-Hant'], ['get', 'name']]);
      }
      const blue = css('--series-1');
      ['course', 'done', 'start'].forEach((s) => map.addSource(s, { type: 'geojson', data: EMPTY }));
      const lay = { 'line-cap': 'round', 'line-join': 'round' };
      map.addLayer({ id: 'course', type: 'line', source: 'course', layout: lay, paint: { 'line-color': blue, 'line-opacity': dark ? 0.4 : 0.35, 'line-width': 6 } });
      map.addLayer({ id: 'done', type: 'line', source: 'done', layout: lay, paint: { 'line-color': blue, 'line-width': 5 } });
      map.addLayer({ id: 'start', type: 'circle', source: 'start', paint: { 'circle-radius': 6, 'circle-color': css('--good'), 'circle-stroke-width': 2, 'circle-stroke-color': css('--surface-1') } });
      mapReady = true;
      renderMap();
      map.once('idle', () => { document.body.dataset.ready = '1'; });
    });
    map.on('dragstart', (e) => { if (e.originalEvent) setFollow(false); });
    $('followBtn').onclick = () => { setFollow(!state.follow); if (state.follow) panToRunner(true); };
    $('fitBtn').onclick = () => { setFollow(false); fitAll(); };
  }
  function setFollow(on) {
    state.follow = on;
    const b = $('followBtn');
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    b.textContent = on ? '跟隨中' : '跟隨跑者';
  }
  function boundsOf(coords) {
    if (!coords.length) return null;
    return coords.reduce((b, c) => b.extend(c), new maplibregl.LngLatBounds(coords[0], coords[0]));
  }
  function fitAll() {
    const coords = [];
    if (state.course) coords.push(...state.course.pts.map((p) => [p.lon, p.lat]));
    const d = state.d;
    if (d && d.pts.length) coords.push(...d.pts.map((p) => [p.lon, p.lat]));
    if (d && d.latest) coords.push([d.latest.lon, d.latest.lat]);
    const b = boundsOf(coords);
    if (b) map.fitBounds(b, { padding: 30, maxZoom: 16, animate: state.fitted });
  }
  function runnerPos() {
    const d = state.d;
    if (!d) return null;
    const r = state.runner;
    if (r.state === 'running' || r.state === 'finished') { if (d.last) return [d.last.lon, d.last.lat]; }
    return d.latest ? [d.latest.lon, d.latest.lat] : null;
  }
  function panToRunner(force) {
    const p = runnerPos();
    if (!p) return;
    if (force || !state.fitted) map.jumpTo({ center: p, zoom: Math.max(map.getZoom(), state.runner.state === 'waiting' ? 15 : 14) });
    else map.easeTo({ center: p, duration: 800 });
  }

  function renderMap() {
    if (!mapReady || !state.runner) return;
    const r = state.runner, c = state.course, d = state.d || {};
    const race = r.mode === 'race' && c;
    map.getSource('course').setData(race ? line(c.pts.map((p) => [p.lon, p.lat])) : EMPTY);
    // 已跑：比賽沿賽道畫到目前距離（比 GPS 軌跡乾淨）；自由跑畫 GPS 軌跡
    let done = EMPTY;
    if (d.pts && d.pts.length > 1) {
      if (race) {
        const at = courseAt(c, d.last.d);
        done = line(c.pts.slice(0, at.i + 1).map((p) => [p.lon, p.lat]).concat([[at.lon, at.lat]]));
      } else done = line(d.pts.map((p) => [p.lon, p.lat]));
    }
    map.getSource('done').setData(done);
    const startPt = race ? [c.pts[0].lon, c.pts[0].lat] : (d.pts && d.pts.length ? [d.pts[0].lon, d.pts[0].lat] : null);
    const showStart = startPt && (r.state === 'waiting' || r.mode === 'free');
    map.getSource('start').setData(showStart ? { type: 'Feature', geometry: { type: 'Point', coordinates: startPt }, properties: {} } : EMPTY);

    const pos = runnerPos();
    const finished = r.state === 'finished';
    if (runnerMk && (finished || !pos || r.state === 'cancelled')) { runnerMk.remove(); runnerMk = null; }
    if (finishMk && !finished) { finishMk.remove(); finishMk = null; }
    if (pos && finished) {
      if (!finishMk) {
        const el = document.createElement('div'); el.className = 'finish-pin'; el.textContent = '🏁';
        finishMk = new maplibregl.Marker({ element: el, anchor: 'bottom-left' }).setLngLat(pos).addTo(map);
      } else finishMk.setLngLat(pos);
    } else if (pos && r.state !== 'cancelled' && r.state !== 'ready') {
      if (!runnerMk) {
        const el = document.createElement('div'); el.className = 'runner';
        el.innerHTML = '<div class="rm-halo"></div><div class="rm-tip"></div><div class="rm-ring">' + avatarTag(r, 40) + '</div>';
        runnerMk = new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, -2] }).setLngLat(pos).addTo(map);
      } else runnerMk.setLngLat(pos);
    }

    if (!state.fitted) {
      if (finished || (!pos && c)) fitAll(); else if (pos) panToRunner(true); else return;
      state.fitted = true;
    } else if (state.follow && pos && !finished) panToRunner(false);
  }

  /* ───────── 圖表（SVG） ───────── */
  function niceTicks(min, max, count) {
    if (!(max > min)) max = min + 1;
    const span = max - min, raw = span / count, mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => span / s <= count) || mag * 10;
    const t = [];
    for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) t.push(+v.toFixed(6));
    return t;
  }
  function interp(data, x) {
    for (let i = 1; i < data.length; i++) {
      const a = data[i - 1], b = data[i];
      if (x >= a.x && x <= b.x) { const t = b.x > a.x ? (x - a.x) / (b.x - a.x) : 0; return { x, y: a.y + (b.y - a.y) * t }; }
    }
    return null;
  }
  function drawChart(el, opt) {
    const W = el.clientWidth || 320, H = el.clientHeight || 170, m = { l: 40, r: 10, t: 10, b: 22 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const data = opt.data.filter((p) => p.y != null && isFinite(p.y));
    if (data.length < 2) { el.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '"><text class="empty" x="' + W / 2 + '" y="' + H / 2 + '" text-anchor="middle">' + (opt.empty || '資料累積中…') + '</text></svg>'; return; }
    const xMax = opt.xMax || data[data.length - 1].x, xMin = 0;
    let yMin = Math.min(...data.map((p) => p.y)), yMax = Math.max(...data.map((p) => p.y));
    const pad = Math.max((yMax - yMin) * 0.12, opt.minSpan || 1);
    yMin -= pad; yMax += pad;
    const X = (x) => m.l + ((x - xMin) / (xMax - xMin || 1)) * pw;
    const Y = opt.invertY ? (y) => m.t + ((y - yMin) / (yMax - yMin)) * ph : (y) => m.t + ph - ((y - yMin) / (yMax - yMin)) * ph;
    const yt = niceTicks(yMin, yMax, 4).filter((v) => v >= yMin && v <= yMax);
    const xt = niceTicks(xMin, xMax, Math.max(3, Math.floor(pw / 60))).filter((v) => v <= xMax);
    let s = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none"><g class="grid">';
    yt.forEach((v) => { s += '<line x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + Y(v) + '" y2="' + Y(v) + '"/>'; });
    s += '</g>';
    yt.forEach((v) => { s += '<text class="tick" x="' + (m.l - 6) + '" y="' + (Y(v) + 3) + '" text-anchor="end">' + opt.yFmt(v) + '</text>'; });
    xt.forEach((v) => { s += '<text class="tick" x="' + X(v) + '" y="' + (H - 6) + '" text-anchor="middle">' + v + (v === xt[xt.length - 1] ? ' km' : '') + '</text>'; });
    const segs = []; let cur = [];
    opt.data.forEach((p) => { if (p.y == null || !isFinite(p.y)) { if (cur.length) segs.push(cur); cur = []; } else cur.push(p); });
    if (cur.length) segs.push(cur);
    const path = (arr) => arr.map((p, i) => (i ? 'L' : 'M') + X(p.x).toFixed(1) + ' ' + Y(p.y).toFixed(1)).join('');
    const area = (arr) => path(arr) + 'L' + X(arr[arr.length - 1].x).toFixed(1) + ' ' + (m.t + ph) + 'L' + X(arr[0].x).toFixed(1) + ' ' + (m.t + ph) + 'Z';
    if (opt.area && opt.split != null) {
      const done = data.filter((p) => p.x <= opt.split), rest = data.filter((p) => p.x >= opt.split), cut = interp(data, opt.split);
      if (cut) { done.push(cut); rest.unshift(cut); }
      if (rest.length > 1) s += '<path class="area-rest" d="' + area(rest) + '"/><path class="line-rest" d="' + path(rest) + '"/>';
      if (done.length > 1) s += '<path class="area" d="' + area(done) + '"/><path class="line" d="' + path(done) + '"/>';
    } else segs.forEach((sg) => { if (sg.length < 2) return; if (opt.area) s += '<path class="area" d="' + area(sg) + '"/>'; s += '<path class="line" d="' + path(sg) + '"/>'; });
    if (opt.split != null) { const c = interp(data, opt.split); if (c) s += '<g class="now"><line x1="' + X(c.x) + '" x2="' + X(c.x) + '" y1="' + m.t + '" y2="' + (m.t + ph) + '"/><circle cx="' + X(c.x) + '" cy="' + Y(c.y) + '" r="5"/></g>'; }
    s += '<g class="hover" visibility="hidden"><line y1="' + m.t + '" y2="' + (m.t + ph) + '"/><circle r="5"/></g><rect x="' + m.l + '" y="0" width="' + pw + '" height="' + H + '" fill="transparent"/></svg>';
    el.innerHTML = s;
    const tip = document.createElement('div'); tip.className = 'tip'; tip.hidden = true; el.appendChild(tip);
    const svg = el.querySelector('svg'), hv = svg.querySelector('.hover'), hl = hv.querySelector('line'), hc = hv.querySelector('circle');
    function show(ev) {
      const rc = svg.getBoundingClientRect(), px = (ev.clientX - rc.left) * (W / rc.width), xv = xMin + ((px - m.l) / pw) * (xMax - xMin);
      let best = data[0];
      for (const p of data) if (Math.abs(p.x - xv) < Math.abs(best.x - xv)) best = p;
      const cx = X(best.x), cy = Y(best.y);
      hl.setAttribute('x1', cx); hl.setAttribute('x2', cx); hc.setAttribute('cx', cx); hc.setAttribute('cy', cy);
      hv.setAttribute('visibility', 'visible');
      tip.innerHTML = opt.tipFmt(best); tip.hidden = false;
      tip.style.left = Math.min(Math.max(cx * (rc.width / W), 60), rc.width - 60) + 'px';
    }
    const hide = () => { hv.setAttribute('visibility', 'hidden'); tip.hidden = true; };
    svg.addEventListener('pointermove', show); svg.addEventListener('pointerdown', show);
    svg.addEventListener('pointerleave', hide); svg.addEventListener('pointercancel', hide);
  }
  function renderCharts() {
    const d = state.d, c = state.course;
    if ($('eleCard').hidden) return;
    const has = d && d.pts && d.pts.length;
    drawChart($('eleChart'), {
      data: has ? d.eleSeries : [], area: true, split: has && c && c.hasEle ? d.last.d / 1000 : null,
      xMax: c ? c.total / 1000 : null, minSpan: 5, yFmt: (v) => Math.round(v),
      tipFmt: (p) => p.x.toFixed(2) + ' km · 高度 ' + Math.round(p.y) + ' m'
    });
    drawChart($('paceChart'), {
      data: has ? d.paceSeries : [], invertY: true, minSpan: 15, xMax: has ? Math.max(d.last.d / 1000, 0.1) : null,
      yFmt: (v) => fmtPace(v).replace('″', ''),
      tipFmt: (p) => p.x.toFixed(2) + ' km · ' + fmtPace(p.y) + '/km' + (p.ts ? ' · ' + fmtClock(p.ts) : ''),
      empty: '開跑後約 1 分鐘出現'
    });
  }

  /* ───────── 畫面 ───────── */
  const tile = (id, label, hint) => '<div class="tile"><div class="label">' + label + '</div><div class="val" id="t_' + id + '">–</div><div class="hint" id="h_' + id + '">' + hint + '</div></div>';
  const TILESETS = {
    wait: () => tile('dist', '已跑距離', 'km') + tile('avg', '平均配速', '/km') + tile('batt', '手機電量', '%'),
    race: () => tile('cur', '目前配速', '近 1 分鐘') + tile('avg', '平均配速', '/km') + tile('ele', '高度', '公尺') + tile('eta', '預估完賽', '依平均配速推算') + tile('spd', '速度', 'km/h') + tile('batt', '手機電量', '%'),
    free: () => tile('cur', '目前配速', '近 1 分鐘') + tile('avg', '平均配速', '只算移動時間') + tile('ele', '高度', '公尺') + tile('mov', '移動時間', '') + tile('spd', '速度', 'km/h') + tile('batt', '手機電量', '%'),
    doneRace: () => tile('avg', '平均配速', '/km') + tile('fast', '最快一公里', '') + tile('gain', '累積爬升', '公尺'),
    doneFree: () => tile('avg', '平均配速', '只算移動時間') + tile('mov', '移動時間', '') + tile('fast', '最快一公里', '')
  };
  const setT = (id, v, h) => { const e = $('t_' + id); if (e) e.textContent = v; if (h != null) { const x = $('h_' + id); if (x) x.textContent = h; } };

  function kindOf(r) {
    if (!r) return 'none';
    if (r.state === 'ready') return 'ready';
    if (r.state === 'cancelled') return 'cancelled';
    if (r.state === 'waiting') return 'wait';
    if (r.state === 'finished') return !r.startedAt ? 'endedEarly' : r.mode === 'free' ? 'doneFree' : 'doneRace';
    return r.mode === 'free' ? 'free' : 'race';
  }
  function showMsg(icon, html) { $('msgIcon').textContent = icon; $('msgText').innerHTML = html; $('msgCard').hidden = false; }

  function applyKind(kind) {
    if (state.kind === kind) return;
    state.kind = kind;
    const r = state.runner, name = esc(r ? r.name : '');
    $('msgCard').hidden = true;
    $('waitCard').hidden = kind !== 'wait';
    const hero = ['race', 'free', 'doneRace', 'doneFree'].includes(kind);
    $('heroCard').hidden = !hero;
    $('tiles').hidden = !(hero || kind === 'wait');
    if (TILESETS[kind]) $('tiles').innerHTML = TILESETS[kind]();
    ['eleCard', 'paceCard', 'splitsCard'].forEach((id) => { $(id).hidden = !hero; });
    $('doneHead').hidden = !(kind === 'doneRace' || kind === 'doneFree');
    $('progressBox').hidden = !(kind === 'race' || kind === 'doneRace');
    $('distLabel').textContent = kind.startsWith('done') ? (kind === 'doneRace' ? '完賽距離' : '總距離') : '已跑距離';
    $('timeLabel').textContent = kind === 'doneRace' ? '完賽時間' : kind === 'doneFree' ? '總時間' : '經過時間';
    if (kind === 'ready') showMsg('⏳', '<b>' + name + ' 還沒開始分享</b><p>跑者設定好 OwnTracks 並按下「開始」後，這裡會自動顯示即時位置，不用重新整理。</p>');
    if (kind === 'cancelled') showMsg('🚫', '<b>' + name + ' 已取消這次分享</b><p>不會再記錄位置。如果他重新設定，會給你新的連結。</p>');
    if (kind === 'endedEarly') showMsg('🛑', '<b>' + name + ' 的分享已結束</b><p>還沒跨過起跑線就停止了分享。</p>');
    renderLegend();
  }
  function renderLegend() {
    const r = state.runner;
    const attr = '<span class="attr">地圖 © OpenFreeMap © OpenStreetMap</span>';
    $('legend').innerHTML = r && r.mode === 'race'
      ? '<span><i style="background:var(--series-1)"></i>已跑</span><span><i style="background:var(--series-1);opacity:.35"></i>剩餘賽道</span>' + attr
      : '<span><i style="background:var(--series-1)"></i>軌跡</span><span><i class="dot-i" style="background:var(--good)"></i>出發點</span>' + attr;
  }

  function renderHeader() {
    const r = state.runner;
    if (!r) return;
    $('hdrAv').innerHTML = avatarTag(r, 40);
    $('title').textContent = r.name + ' 的即時位置';
    document.title = r.name + ' · 即時位置';
    $('sub').textContent = r.mode === 'race' ? (state.info ? courseLabel(state.info) : (r.course && r.course.label) || '比賽') : '自由跑・' + (r.state === 'finished' ? '已結束' : '練習中');
  }

  function render() {
    const r = state.runner, d = state.d, c = state.course;
    if (!r) return;
    renderHeader();
    const kind = kindOf(r);
    applyKind(kind);
    if (kind === 'wait') {
      setT('dist', '–'); setT('avg', '–');
      setT('batt', d && d.batt != null ? Math.round(d.batt) : '–', d && d.batt != null && d.batt < 20 ? '% · 電量偏低' : '%');
    }
    if (d && d.pts && d.pts.length) {
      const L = d.last;
      $('dist').textContent = (L.d / 1000).toFixed(2);
      setT('avg', fmtPace(d.avgPace));
      setT('cur', d.curPace === null ? '停止中' : fmtPace(d.curPace));
      setT('spd', d.curSpeed == null ? '–' : d.curSpeed.toFixed(1));
      setT('ele', L.ele == null ? '–' : Math.round(L.ele), c && c.hasEle ? '公尺（賽道）' : '公尺（GPS）');
      setT('batt', d.batt == null ? '–' : Math.round(d.batt), d.batt != null && d.batt < 20 ? '% · 電量偏低' : '%');
      setT('mov', fmtDur(d.movingMs), '停下 ' + fmtDur(Math.max(0, d.totalMs - d.movingMs)));
      setT('fast', d.fastest ? fmtPace(d.fastest.pace) : '–', d.fastest ? '第 ' + d.fastest.km + ' km' : '跑滿 1 公里後');
      setT('gain', state.info && state.info.gain_m ? state.info.gain_m : Math.round(d.gain));
      if (d.eta) setT('eta', fmtClock(d.eta.clock), '成績約 ' + fmtDur(d.eta.finishMs));
    } else if (kind === 'race' || kind === 'free') {
      $('dist').textContent = '0.00';
    }
    if (c && (kind === 'race' || kind === 'doneRace')) {
      const done = d && d.last ? d.last.d : 0, pct = Math.min(100, (done / c.total) * 100);
      $('progressFill').style.width = pct.toFixed(1) + '%';
      $('progressBar').setAttribute('aria-valuenow', pct.toFixed(0));
      $('progressPct').textContent = pct.toFixed(0) + '%';
      $('remain').textContent = kind === 'doneRace' ? '全程 ' + (c.total / 1000).toFixed(3).replace(/0+$/, '') + ' km' : '剩 ' + ((c.total - done) / 1000).toFixed(2) + ' km';
    }
    if (kind === 'doneRace' || kind === 'doneFree') {
      const why = { auto: '抵達終點', manual: '按下完賽', timeout: '超過 2 小時沒有新位置，自動結束' }[r.reason] || '';
      $('doneTitle').textContent = kind === 'doneRace' ? (r.reason === 'timeout' ? r.name + ' 的分享已結束' : r.name + ' 完賽了！') : r.name + ' 跑完了！';
      $('doneSub').textContent = fmtClock(r.startedAt) + (kind === 'doneRace' ? ' 跨過起跑線' : ' 出發') + '・' + fmtClock(r.finishedAt) + ' ' + (r.reason === 'auto' ? '抵達終點' : '結束') + (r.reason === 'timeout' ? '（' + why + '）' : '');
    }
    renderSplits();
    renderMap();
    renderCharts();
    renderTick();
  }

  function renderSplits() {
    const d = state.d, tb = $('splits');
    if (!d || !d.splits || !d.splits.length) { tb.innerHTML = '<tr><td colspan="3" class="muted">跑滿 1 公里後出現</td></tr>'; return; }
    tb.innerHTML = d.splits.slice().reverse().map((s) => '<tr' + (s.partial ? ' class="partial"' : '') + '><td>' + (s.partial ? s.km.toFixed(2) + '（進行中）' : s.km) + '</td><td>' + fmtPace(s.pace) + '</td><td>' + fmtDur(s.cum) + '</td></tr>').join('');
  }

  function renderStatus() {
    const st = $('status'), r = state.runner, d = state.d;
    let s = 'idle', t = '連線中…';
    if (state.fatal) { s = 'error'; t = '無法顯示'; }
    else if (r) {
      const lastTs = r.lastTs || (d && d.latest && d.latest.ts);
      const age = lastTs ? (Date.now() - lastTs) / 1000 : Infinity;
      if (r.state === 'finished') t = r.mode === 'race' && r.reason !== 'timeout' ? '已完賽' : '已結束';
      else if (r.state === 'cancelled') t = '已取消';
      else if (r.state === 'ready') t = '尚未開始';
      else if (age < LIVE_SEC) { s = 'live'; t = r.state === 'waiting' ? '即時・會場中' : '即時・' + fmtAgo(age); }
      else if (age < STALE_SEC) { s = 'lag'; t = '訊號延遲・' + fmtAgo(age); }
      else if (isFinite(age)) { s = 'lag'; t = '最後定位 ' + fmtAgo(age); }
      else t = r.state === 'waiting' ? '等待定位' : '等待定位';
    }
    if (state.err && Date.now() - state.lastOk > POLL_MS * 2) { s = 'error'; t = '連線失敗，重試中'; }
    st.dataset.state = s;
    $('statusText').textContent = t;
  }

  function renderTick() {
    const r = state.runner, d = state.d;
    if (r) {
      if (r.state === 'running' && r.startedAt) $('elapsed').textContent = fmtDur(Date.now() - r.startedAt);
      else if (r.state === 'finished' && r.startedAt) $('elapsed').textContent = fmtDur(r.finishedAt - r.startedAt);
      if (r.state === 'waiting') {
        const gun = r.course && r.course.gun;
        const note = state.info && state.info.gun_note ? '（待官方公告）' : '';
        if (gun && gun > Date.now()) {
          $('waitLabel').textContent = '等待起跑・距離鳴槍';
          $('countdown').textContent = fmtDur(gun - Date.now(), true);
        } else {
          $('waitLabel').textContent = gun ? '已鳴槍・等待跨過起跑線' : '等待跨過起跑線';
          $('countdown').textContent = gun ? '+' + fmtDur(Date.now() - gun, true) : '–';
        }
        $('waitNote').innerHTML = (gun ? '官方鳴槍 ' + fmtClock(gun) + note + '。' : '') + esc(r.name) + ' 跨過起跑線後會自動開始計時<br>（分梯次起跑也會以本人跨線的時間計算）';
      }
      const lastTs = r.lastTs || (d && d.latest && d.latest.ts);
      $('updated').textContent = lastTs ? '跑者最後定位：' + fmtClock(lastTs) + '（' + fmtAgo((Date.now() - lastTs) / 1000) + '）' : '已連線，等待跑者的第一筆定位';
    } else if (!state.fatal) $('updated').textContent = state.lastOk ? '已連線' : '連線中…';
    renderStatus();
  }

  /* ───────── 讀取 ───────── */
  const LS_KEY = 'rt_view_' + RID;
  function loadCache() {
    if (DEMO) return;
    try {
      const j = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
      if (j && Array.isArray(j.points)) { j.points.forEach((p) => state.raw.set(p.ts, p)); state.cursor = j.cursor || 1; state.epoch = j.epoch; state.sess = j.sess; }
    } catch (e) { /* 忽略 */ }
  }
  function saveCache() {
    if (DEMO) return;
    try { localStorage.setItem(LS_KEY, JSON.stringify({ cursor: state.cursor, epoch: state.epoch, sess: state.sess, points: Array.from(state.raw.values()) })); } catch (e) { /* 容量滿就算了 */ }
  }
  function resetPoints() { state.raw.clear(); state.cursor = 1; state.fitted = false; }

  async function setCourse(r) {
    const cid = r.mode === 'race' && r.course ? r.course.id : null;
    if (cid === state.courseId) return;
    state.courseId = cid; state.course = null; state.info = null;
    if (!cid) return;
    try {
      const list = await loadCourses();
      const info = list.find((x) => x.id === cid);
      if (!info) throw new Error('找不到賽道 ' + cid);
      state.info = info;
      state.course = await loadCourseGeo(info);
    } catch (e) {
      $('errBanner').textContent = '賽道讀取失敗（' + e.message + '），改用 GPS 累計距離'; $('errBanner').hidden = false;
    }
  }

  let pollTimer = null, inflight = false;
  async function poll() {
    clearTimeout(pollTimer);
    if (inflight) return;
    inflight = true;
    try {
      if (DEMO) await demoTick();
      else {
        let j = await apiGet({ r: RID, after: state.cursor });
        if (!j.ok) {
          if (j.error === 'not_found') { state.fatal = 'not_found'; }
          throw new Error(errText(j.error));
        }
        const r = j.runner;
        if ((state.epoch != null && j.epoch !== state.epoch) || (state.sess != null && r.sess !== state.sess) || j.cursor < state.cursor) {
          resetPoints(); // 試算表清理過或跑者重新建立 → 從頭抓
          j = await apiGet({ r: RID, after: 1 });
          if (!j.ok) throw new Error(errText(j.error));
        }
        state.epoch = j.epoch; state.sess = j.runner.sess;
        (j.points || []).forEach((p) => state.raw.set(p.ts, p));
        state.cursor = j.cursor;
        await setCourse(j.runner);
        state.runner = j.runner;
        saveCache();
      }
      state.lastOk = Date.now(); state.err = null;
      if (!/賽道/.test($('errBanner').textContent)) $('errBanner').hidden = true;
    } catch (e) {
      state.err = e.message || String(e);
      if (state.fatal === 'not_found') {
        state.runner = null;
        $('msgCard').hidden = false; $('msgIcon').textContent = '🔍';
        $('msgText').innerHTML = '<b>找不到這個分享</b><p>連結可能打錯，或分享已結束超過 3 天、資料已刪除。</p>';
        ['waitCard', 'heroCard', 'tiles', 'eleCard', 'paceCard', 'splitsCard'].forEach((id) => { $(id).hidden = true; });
        $('updated').textContent = '';
      } else if (/EXEC_URL/.test(state.err)) { $('errBanner').textContent = state.err; $('errBanner').hidden = false; }
    } finally { inflight = false; }
    if (state.runner) { state.d = derive(); render(); } else renderTick();
    if (state.fatal) return;
    const r = state.runner;
    const slow = r && (r.state === 'finished' || r.state === 'cancelled');
    if (!document.hidden) pollTimer = setTimeout(poll, slow ? 60e3 : POLL_MS);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); else clearTimeout(pollTimer); });

  /* ───────── 示範模式 ───────── */
  let demo = null;
  async function demoTick() {
    const now = Date.now();
    if (!demo) {
      const list = await loadCourses();
      const info = list.find((x) => x.id === 'tpe2026_42k') || list[0];
      const start = now - 47 * 60e3;
      demo = { info, start, t: start - 20 * 10e3, d: 0, batt: 92 };
      state.runner = { id: 'demo', name: '示範跑者', avatar: 'cheetah', mode: 'race', sess: 1, course: { id: info.id, label: courseLabel(info), official_m: info.official_m, gun: start - 4 * 60e3 }, state: 'running', startedAt: start, finishedAt: null, reason: null };
      await setCourse(state.runner);
    }
    const c = state.course;
    while (demo.t + 10e3 <= now && demo.d < c.total) {
      demo.t += 10e3;
      const minute = (demo.t - demo.start) / 60000;
      if (demo.t >= demo.start) {
        const pace = 335 + 18 * Math.sin(minute / 4) + (minute > 21 && minute < 22.5 ? 300 : 0) + (Math.random() - 0.5) * 12;
        demo.d = Math.min(c.total, demo.d + 10 / pace * 1000);
      }
      demo.batt -= 0.01;
      const p = courseAt(c, demo.d), j = () => (Math.random() - 0.5) * 0.00005;
      state.raw.set(demo.t, { ts: demo.t, lat: p.lat + j() - (demo.t < demo.start ? 0.0004 : 0), lon: p.lon + j(), alt: 8 + Math.random() * 4, acc: 5, batt: Math.round(demo.batt) });
    }
    state.runner.lastTs = demo.t;
  }

  /* ───────── 啟動 ───────── */
  $('pollSec').textContent = Math.round(POLL_MS / 1000);
  $('demoBanner').hidden = !DEMO;
  if (location.protocol === 'file:') { $('errBanner').innerHTML = '請用網址開啟本頁（直接開啟本機檔案時無法讀取資料）'; $('errBanner').hidden = false; }
  initMap();
  loadCache();
  poll();
  setInterval(renderTick, 1000);
  let rz;
  addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(renderCharts, 150); });
})();
