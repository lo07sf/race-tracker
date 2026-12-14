/* 成績分享圖：完賽後在手機上直接畫一張 1080×1920 的 PNG（IG／FB 限時動態的 9:16）
   版面：標題 → 路線圖（外框一圈角色腳印、地圖或方格紙底、比例尺）→ 頭像獎牌 → 大字時間 → 三格數據
   底圖可選「地圖」或「方格紙」：比賽（賽道公開）預設地圖；自由跑預設方格紙——
   常從家門口出發，街道底圖會露出住家附近，要跑者自己打開才用地圖。
   地圖用到時才載入 MapLibre（觀看頁同一版），在畫面外畫好再貼進來；失敗就退回方格紙。
   用法：RT.openShareImage({ runner, pts, course, title, distKm, elapsedMs, avgPace }) */
(function () {
  const RT = window.RT;
  const W = 360, H = 640, SCALE = 3;           // 用 360×640 排版，輸出放大 3 倍
  const MAP_W = 320, PAD = 20, PADB = 58;      // 地圖框：下緣留給頭像獎牌和比例尺
  const FONT = '"Huninn", "Microsoft JhengHei", "PingFang TC", sans-serif';
  const THEME = {
    light: { paper: '#fdf8e1', mapbg: '#fff', ink: '#000', sub: '#4d4d4d', grid: '#dde9f3', halo: '#000', line: '#61b2e4', km: '#fcea2b',
      fp: '#000', ring: '#000', tileLine: '#000', tiles: ['#fcea2b', '#61b2e4', '#b1cc33'], tileSub: '#4d4d4d' },
    dark: { paper: '#16202e', mapbg: '#213046', ink: '#fff', sub: '#c9ccd4', grid: '#2c3e5a', halo: '#0b111b', line: '#61b2e4', km: '#92d3f5',
      fp: '#fff', ring: '#fff', tileLine: '#fff', tiles: ['#92d3f5', '#61b2e4', '#fcea2b'], tileSub: '#000' }
  };

  const svgUrl = (svg) => 'data:image/svg+xml,' + encodeURIComponent(svg);
  function loadImg(src) {
    return new Promise((ok, bad) => { const im = new Image(); im.onload = () => ok(im); im.onerror = bad; im.src = src; });
  }
  function avatarSrc(r) {
    if (r && r.avatar === 'selfie' && r.avatarImg) return r.avatarImg;
    const id = r && window.AVATARS && AVATARS[r.avatar] && r.avatar !== 'selfie' ? r.avatar : 'turtle';
    return svgUrl('<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 64 64">' + AVATARS[id].svg + '</svg>');
  }

  /* ───── 地圖底圖 ───── */
  const MAPLIB = 'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js';
  let libP = null;
  function loadMapLib() {
    if (window.maplibregl) return Promise.resolve();
    if (!libP) libP = new Promise((ok, bad) => {
      const s = document.createElement('script'); s.src = MAPLIB; s.onload = ok;
      s.onerror = () => { libP = null; bad(new Error('maplibre')); };
      document.head.appendChild(s);
    });
    return libP;
  }
  // 在畫面外開一張跟地圖框一樣大的地圖（像素放大 SCALE 倍），等圖磚畫完把整張畫布交回去
  // center／zoom 由路線投影換算：zoom 讓「每度經度的像素」跟路線投影一致，底圖和軌跡才會對齊
  async function mapCanvas(w, h, center, zoom, dark) {
    await loadMapLib();
    const box = document.createElement('div');
    box.style.cssText = `position:fixed;left:-10000px;top:0;width:${w}px;height:${h}px;pointer-events:none`;
    document.body.appendChild(box);
    const map = new maplibregl.Map({
      container: box, style: 'https://tiles.openfreemap.org/styles/' + (dark ? 'dark' : 'positron'),
      center, zoom, interactive: false, attributionControl: false, preserveDrawingBuffer: true,
      pixelRatio: SCALE, fadeDuration: 0
    });
    try {
      await new Promise((ok, bad) => {
        const t = setTimeout(() => bad(new Error('map timeout')), 15000);
        map.on('error', () => {}); // 個別圖磚失敗不中斷
        map.once('load', () => {
          for (const l of map.getStyle().layers) {
            if (l.type === 'symbol' && map.getLayoutProperty(l.id, 'text-field')) map.setLayoutProperty(l.id, 'text-field', ['coalesce', ['get', 'name:zh-Hant'], ['get', 'name']]);
          }
          map.once('idle', () => { clearTimeout(t); ok(); });
        });
      });
      const src = map.getCanvas(), out = document.createElement('canvas');
      out.width = src.width; out.height = src.height;
      out.getContext('2d').drawImage(src, 0, 0);
      return out;
    } finally { map.remove(); box.remove(); }
  }

  /* ───── 數據 ───── */
  function fastestKm(pts, t0) {
    let k = 1, prevT = t0, best = null;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      while (k * 1000 <= b.d && k * 1000 > a.d) {
        const t = a.ts + (b.ts - a.ts) * ((k * 1000 - a.d) / (b.d - a.d));
        const p = (t - prevT) / 1000;
        if (best == null || p < best) best = p;
        prevT = t; k++;
      }
    }
    return best;
  }
  // 路線：比賽＝賽道上已跑過的那段（形狀乾淨）；自由跑＝實際 GPS 軌跡
  function routeOf(o) {
    const lastD = o.pts.length ? o.pts[o.pts.length - 1].d : 0;
    if (o.course && lastD > 0) {
      const cp = o.course.pts.filter((p) => p.d <= lastD);
      const end = RT.courseAt(o.course, lastD);
      return { line: cp.concat([{ lat: end.lat, lon: end.lon, d: lastD }]), at: (d) => RT.courseAt(o.course, d), lastD };
    }
    const P = o.pts;
    const at = (d) => {
      let lo = 0, hi = P.length - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (P[m].d <= d) lo = m; else hi = m; }
      const a = P[lo], b = P[hi], t = b.d > a.d ? Math.max(0, Math.min(1, (d - a.d) / (b.d - a.d))) : 0;
      return { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
    };
    return { line: P, at, lastD };
  }
  const kmStep = (km) => (km <= 6 ? 1 : km <= 12 ? 2 : km <= 50 ? 5 : 10);

  /* ───── 腳印沿線走 ───── */
  function dense(P) {
    const out = [P[0]];
    for (let i = 1; i < P.length; i++) {
      const [ax, ay] = P[i - 1], [bx, by] = P[i], L = Math.hypot(bx - ax, by - ay), n = Math.floor(L);
      for (let k = 1; k <= n; k++) out.push([ax + (bx - ax) * k / L, ay + (by - ay) * k / L]);
    }
    return out;
  }
  // 每 step px 踩一個腳印：左右腳交替、各往旁邊偏 off、腳尖朝前進方向
  function walk(ctx, P, step, size, off, img, start) {
    const Q = dense(P), k = size / 72;
    for (let i = start, n = 0; i < Q.length; i += step, n++) {
      const a = Q[Math.max(0, i - 4)], b = Q[Math.min(Q.length - 1, i + 4)];
      const ux = b[0] - a[0], uy = b[1] - a[1], L = Math.hypot(ux, uy) || 1;
      const left = n % 2 === 0, sg = left ? 1 : -1;
      ctx.save();
      ctx.translate(Q[i][0] + sg * uy / L * off, Q[i][1] - sg * ux / L * off);
      ctx.rotate(Math.atan2(uy, ux) + Math.PI / 2);
      ctx.scale(left ? k : -k, k);
      ctx.drawImage(img, -36, -36, 72, 72);
      ctx.restore();
    }
  }
  function roundRectPts(x0, y0, x1, y1, r) {
    const P = [], arc = (cx, cy, a0) => { for (let i = 0; i <= 8; i++) { const a = (a0 + i * 90 / 8) * Math.PI / 180; P.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); } };
    arc(x0 + r, y0 + r, 180); arc(x1 - r, y0 + r, 270); arc(x1 - r, y1 - r, 0); arc(x0 + r, y1 - r, 90); P.push(P[0]);
    return P;
  }
  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function text(ctx, s, x, y, size, color, opt) {
    opt = opt || {};
    const f = (z) => (opt.bold ? 'bold ' : '') + z + 'px ' + FONT;
    ctx.font = f(size);
    if (opt.max) { const w = ctx.measureText(s).width; if (w > opt.max) ctx.font = f(size * opt.max / w); }
    ctx.fillStyle = color; ctx.textAlign = opt.align || 'center'; ctx.textBaseline = opt.base || 'middle';
    ctx.fillText(s, x, y);
  }
  function drawMedal(ctx, cx, cy, m, label) {
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(-6 * Math.PI / 180); ctx.scale(m / 72, m / 72); ctx.translate(-36, -36);
    ctx.lineWidth = 2.5; ctx.strokeStyle = '#000'; ctx.lineJoin = 'round';
    [['M18 2h12l12 30-10 3z', '#61b2e4'], ['M54 2H42L30 32l10 3z', '#d22f27']].forEach(([d, c]) => { const p = new Path2D(d); ctx.fillStyle = c; ctx.fill(p); ctx.stroke(p); });
    ctx.beginPath(); ctx.arc(36, 50, 19, 0, Math.PI * 2); ctx.fillStyle = '#fcea2b'; ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.arc(36, 50, 13.5, 0, Math.PI * 2); ctx.lineWidth = 1.6; ctx.stroke();
    text(ctx, label, 36, 55, label.length > 3 ? 11 : label.length > 2 ? 13 : 15, '#000', { bold: true, base: 'alphabetic' });
    ctx.restore();
  }

  /* ───── 畫整張圖 ───── */
  // opt.map：用地圖底圖；opt.cache：同一次分享重畫時沿用已載好的地圖（切換深淺色、開關地圖不用重抓）
  async function render(o, themeName, opt) {
    opt = opt || {};
    const T = THEME[themeName], r = o.runner;
    const race = r.mode === 'race' && !!o.course;
    const d0 = new Date(r.startedAt);
    const date = d0.getFullYear() + '/' + String(d0.getMonth() + 1).padStart(2, '0') + '/' + String(d0.getDate()).padStart(2, '0');
    const head = (race && o.title ? o.title : '自由跑') + '・' + date;
    const h2 = r.name + (race && !RT.autoEnded(r) ? ' 完賽！' : ' 跑完了！');
    const time = RT.fmtDur(o.elapsedMs);
    const fast = fastestKm(o.pts, r.startedAt);
    const tiles = [['距離', o.distKm.toFixed(2)], ['平均配速', RT.fmtPace(o.avgPace)], fast != null ? ['最快一公里', RT.fmtPace(fast)] : ['出發時間', RT.fmtClock(r.startedAt)]];
    const medal = RT.autoEnded(r) || !o.distKm ? '' : race && r.course && r.course.official_m ? Math.round(r.course.official_m / 1000) + 'K' : o.distKm.toFixed(o.distKm < 10 ? 1 : 0) + 'K';

    // 字型（Huninn 依用到的字分批下載）和圖片先準備好
    const allText = head + h2 + time + tiles.flat().join('') + medal + '完賽時間總時間kmm0123456789';
    if (document.fonts && document.fonts.load) {
      try { await Promise.all([document.fonts.load('24px Huninn', allText), document.fonts.load('bold 24px Huninn', allText)]); } catch (e) { /* 用備用字型 */ }
    }
    const [avImg, fpImg] = await Promise.all([
      loadImg(avatarSrc(r)).catch(() => null),
      loadImg(svgUrl(RT.fpCard(r.avatar, 72, T.fp, T.paper))).catch(() => null)
    ]);

    // 路線投影：等比例，框高跟著路線形狀（150～262）
    const R = routeOf(o);
    const st = Math.max(1, Math.floor(R.line.length / 600));
    const line = R.line.filter((_, i) => i % st === 0 || i === R.line.length - 1);
    const kx = Math.cos((line[0] ? line[0].lat : 25) * Math.PI / 180);
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    line.forEach((p) => { x0 = Math.min(x0, p.lon * kx); x1 = Math.max(x1, p.lon * kx); y0 = Math.min(y0, p.lat); y1 = Math.max(y1, p.lat); });
    // 原地繞小圈不要被放到超大：長邊至少約 200 公尺（只看長邊；兩邊各自撐開的話，
    // 東西向的扁長路線會被撐成最高的框，路線擠在上半部 → 12/9 實測）
    const MIN = 0.002;
    const grow = (a, b, n) => { const c = (a + b) / 2; return [c - n / 2, c + n / 2]; };
    const big = Math.max(x1 - x0, y1 - y0);
    if (big < 1e-6) { [x0, x1] = grow(x0, x1, MIN); [y0, y1] = grow(y0, y1, MIN); } // 只有一個點
    else if (big < MIN) { const k = MIN / big; [x0, x1] = grow(x0, x1, (x1 - x0) * k); [y0, y1] = grow(y0, y1, (y1 - y0) * k); } // 等比例放大到長邊＝MIN
    if (x1 - x0 < 1e-6) [x0, x1] = grow(x0, x1, 1e-6); // 完全南北或東西一直線：避免除以 0
    if (y1 - y0 < 1e-6) [y0, y1] = grow(y0, y1, 1e-6);
    const fitS = (MAP_W - 2 * PAD) / (x1 - x0);
    const MAPH = Math.round(Math.max(150, Math.min(262, (y1 - y0) * fitS + PAD + PADB)));
    const s = Math.min((MAP_W - 2 * PAD) / (x1 - x0), (MAPH - PAD - PADB) / (y1 - y0));

    // 直向排版：整組上下置中
    const total = 62 + 14 + MAPH + 76 + 16 + 72 + 22 + 60;
    const headTop = Math.max(20, (H - total) / 2), mapX = 20, mapY = headTop + 76;
    const badgeTop = mapY + MAPH - 50, timeTop = badgeTop + 126 + 16, tilesTop = timeTop + 94;
    const ox = mapX + (MAP_W - (x1 - x0) * s) / 2, oy = mapY + PAD + ((MAPH - PAD - PADB) - (y1 - y0) * s) / 2;
    const X = (p) => ox + (p.lon * kx - x0) * s, Y = (p) => oy + (y1 - p.lat) * s;

    // 地圖底圖：框中心對應的經緯度＋讓比例一致的 zoom（MapLibre 圖磚 512px：每度經度 = 512·2^z / 360 px）
    let mapImg = null;
    if (opt.map) {
      const cache = opt.cache || {}, key = themeName + '|' + MAPH;
      try {
        if (!cache[key]) {
          const center = [((mapX + MAP_W / 2 - ox) / s + x0) / kx, y1 - (mapY + MAPH / 2 - oy) / s];
          const zoom = Math.log2(s * kx * 360 / 512);
          cache[key] = mapCanvas(MAP_W, MAPH, center, zoom, themeName === 'dark');
        }
        mapImg = await cache[key];
      } catch (e) { delete cache[key]; mapImg = null; } // 沒網路／逾時 → 方格紙
    }

    const cv = document.createElement('canvas');
    cv.width = W * SCALE; cv.height = H * SCALE;
    const ctx = cv.getContext('2d');
    ctx.scale(SCALE, SCALE);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.fillStyle = T.paper; ctx.fillRect(0, 0, W, H);

    // 標題
    text(ctx, head, W / 2, headTop + 10, 13, T.sub, { max: 320 });
    text(ctx, h2, W / 2, headTop + 37, 24, T.ink, { bold: true, max: 320 });

    // 路線框：地圖底圖，或底色＋方格紙
    ctx.save();
    rr(ctx, mapX, mapY, MAP_W, MAPH, 14); ctx.fillStyle = T.mapbg; ctx.fill(); ctx.clip();
    if (mapImg) ctx.drawImage(mapImg, mapX, mapY, MAP_W, MAPH);
    else {
      ctx.strokeStyle = T.grid; ctx.lineWidth = 1; ctx.beginPath();
      for (let gx = mapX + 16; gx < mapX + MAP_W; gx += 16) { ctx.moveTo(gx, mapY); ctx.lineTo(gx, mapY + MAPH); }
      for (let gy = mapY + 16; gy < mapY + MAPH; gy += 16) { ctx.moveTo(mapX, gy); ctx.lineTo(mapX + MAP_W, gy); }
      ctx.stroke();
    }

    // 軌跡（黑邊＋藍線）
    if (line.length > 1) {
      ctx.beginPath(); line.forEach((p, i) => (i ? ctx.lineTo(X(p), Y(p)) : ctx.moveTo(X(p), Y(p))));
      ctx.strokeStyle = T.halo; ctx.lineWidth = 7; ctx.stroke();
      ctx.strokeStyle = T.line; ctx.lineWidth = 4; ctx.stroke();
    }
    // 公里標記
    const step = kmStep(R.lastD / 1000);
    for (let m = step; m * 1000 < R.lastD; m += step) {
      const p = R.at(m * 1000), x = X(p), y = Y(p);
      ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2); ctx.fillStyle = T.km; ctx.fill(); ctx.strokeStyle = '#000'; ctx.lineWidth = 1.6; ctx.stroke();
      text(ctx, String(m), x, y + 0.3, m >= 10 ? 6.5 : 7, '#000', { bold: true });
    }
    if (line.length) {
      // 終點小旗子＋起點綠點
      const b = line[line.length - 1], fx = X(b) - 4, fy = Y(b) - 15;
      ctx.strokeStyle = T.ink === '#fff' ? '#fff' : '#000'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(fx, fy + 13); ctx.stroke();
      for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) { ctx.fillStyle = (i + j) % 2 ? '#fff' : '#000'; ctx.fillRect(fx + i * 2.5, fy + j * 2.5, 2.5, 2.5); }
      ctx.lineWidth = 0.8; ctx.strokeStyle = '#000'; ctx.strokeRect(fx, fy, 10, 7.5);
      const a = line[0];
      ctx.beginPath(); ctx.arc(X(a), Y(a), 5, 0, Math.PI * 2); ctx.fillStyle = '#2e8b2e'; ctx.fill(); ctx.strokeStyle = '#000'; ctx.lineWidth = 1.6; ctx.stroke();
    }
    // 比例尺（右下）：挑 40px 以上的整數長度
    const pxPerM = s / 111320;
    const sm = [100, 200, 500, 1000, 2000, 5000, 10000, 20000].find((v) => v * pxPerM >= 40) || 20000;
    const L = sm * pxPerM, sx = mapX + MAP_W - 16 - L, sy = mapY + MAPH - 20;
    if (mapImg) { // 地圖上的路名會跟比例尺、來源標示疊在一起 → 墊一塊半透明底
      ctx.save(); ctx.globalAlpha = 0.85; ctx.fillStyle = T.mapbg;
      rr(ctx, sx - 6, sy - 13, L + 12, 22, 6); ctx.fill();
      rr(ctx, mapX + 12, sy - 3, 60, 12, 5); ctx.fill();
      ctx.restore();
    }
    ctx.lineWidth = 1.2; ctx.strokeStyle = T.ink;
    ctx.fillStyle = T.ink; ctx.fillRect(sx, sy, L / 2, 5); ctx.strokeRect(sx, sy, L / 2, 5);
    ctx.fillStyle = T.mapbg; ctx.fillRect(sx + L / 2, sy, L / 2, 5); ctx.strokeRect(sx + L / 2, sy, L / 2, 5);
    text(ctx, sm >= 1000 ? sm / 1000 + ' km' : sm + ' m', sx + L / 2, sy - 4, 8, T.ink, { bold: true, base: 'alphabetic' });
    // 地圖資料授權（ODbL）要求標示來源
    if (mapImg) text(ctx, '© OpenStreetMap', mapX + 16, sy + 3, 6.5, T.sub, { align: 'left' });
    ctx.restore();

    // 外框：一圈角色腳印
    if (fpImg) walk(ctx, roundRectPts(mapX + 1.5, mapY + 1.5, mapX + MAP_W - 1.5, mapY + MAPH - 1.5, 16), 19, 14, 3.4, fpImg, 6);

    // 頭像＋獎牌
    const cx = W / 2, cy = badgeTop + 48;
    ctx.beginPath(); ctx.arc(cx + 3, cy + 3, 48, 0, Math.PI * 2); ctx.fillStyle = '#000'; ctx.fill();
    ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, 48, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.clip();
    if (avImg) {
      // 自拍照不一定是正方形：裁成置中的正方形
      const iw = avImg.naturalWidth || 512, ih = avImg.naturalHeight || 512, z = Math.min(iw, ih);
      ctx.drawImage(avImg, (iw - z) / 2, (ih - z) / 2, z, z, cx - 46, cy - 46, 92, 92);
    }
    ctx.restore();
    ctx.beginPath(); ctx.arc(cx, cy, 46.75, 0, Math.PI * 2); ctx.strokeStyle = T.ring; ctx.lineWidth = 2.5; ctx.stroke();
    if (medal) { const m = 96 * 0.58; drawMedal(ctx, cx, badgeTop + 96 * 1.3 - m / 2, m, medal); }

    // 大字時間
    text(ctx, time, W / 2, timeTop + 28, 52, T.ink, { bold: true, max: 330 });
    text(ctx, race && !RT.autoEnded(r) ? '完賽時間' : '總時間', W / 2, timeTop + 62, 10, T.sub);

    // 三格數據
    const tw = (MAP_W - 20) / 3, th = 58;
    tiles.forEach(([lab, val], i) => {
      const x = 20 + i * (tw + 10), y = tilesTop;
      rr(ctx, x + 3, y + 3, tw, th, 12); ctx.fillStyle = '#000'; ctx.fill();
      rr(ctx, x, y, tw, th, 12); ctx.fillStyle = T.tiles[i]; ctx.fill(); ctx.strokeStyle = T.tileLine; ctx.lineWidth = 2.5; ctx.stroke();
      text(ctx, lab, x + tw / 2, y + 17, 10, T.tileSub);
      text(ctx, val, x + tw / 2, y + 38, 18, '#000', { bold: true, max: tw - 12 });
    });

    return new Promise((ok, bad) => cv.toBlob((b) => (b ? ok(b) : bad(new Error('toBlob'))), 'image/png'));
  }

  /* ───── 面板：選淺色／深色 → 預覽 → 分享或下載 ───── */
  function openShareImage(o) {
    const r = o.runner;
    let theme = document.documentElement.dataset.scheme === 'dark' ? 'dark' : 'light';
    let useMap = !!o.course; // 比賽：賽道本來就公開 → 預設地圖；自由跑：預設方格紙（不露出住家附近）
    const mapCache = {};
    let blob = null, url = null, seq = 0;
    // 檔名用「按下載／分享當下」的日期時間（到秒）：同一天下載第二次、換主題再下載都不會撞名覆蓋
    const p2 = (n) => String(n).padStart(2, '0');
    const fname = () => { const t = new Date(); return '成績_' + t.getFullYear() + p2(t.getMonth() + 1) + p2(t.getDate()) + '_' + p2(t.getHours()) + p2(t.getMinutes()) + p2(t.getSeconds()) + '.png'; };

    const host = document.createElement('div');
    host.innerHTML = `<div class="sheet-bg"><div class="sheet share-sheet" role="dialog" aria-modal="true" aria-label="成績圖片">
      <h3>成績圖片</h3>
      <div class="share-picks">
        <div class="theme-pick" role="group" aria-label="配色"><button type="button" data-th="light">淺色</button><button type="button" data-th="dark">深色</button></div>
        <div class="theme-pick" role="group" aria-label="路線底圖"><button type="button" data-bg="map">地圖</button><button type="button" data-bg="grid">方格紙</button></div>
      </div>
      <div class="share-prev"><img alt="成績圖片預覽"></div>
      <p class="share-hint" id="shareMapNote" hidden>地圖會顯示出發地附近的街道，分享前請確認</p>
      <p class="share-hint">也可以長按圖片直接儲存</p>
      <button class="btn primary big" type="button" data-a="share">分享圖片</button>
      <button class="btn big" type="button" data-a="dl">下載圖片</button>
    </div></div>`;
    document.body.appendChild(host);
    const bg = host.firstChild, img = host.querySelector('.share-prev img');
    if (!navigator.canShare) { host.querySelector('[data-a="share"]').remove(); host.querySelector('[data-a="dl"]').classList.add('primary'); }
    const close = () => { if (url) URL.revokeObjectURL(url); host.remove(); };
    bg.addEventListener('click', (e) => { if (e.target === bg) close(); });

    async function draw() {
      const my = ++seq;
      host.querySelectorAll('[data-th]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.th === theme)));
      host.querySelectorAll('[data-bg]').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.bg === 'map') === useMap)));
      host.querySelector('#shareMapNote').hidden = !(useMap && !o.course);
      img.style.opacity = '.4'; blob = null;
      try {
        const b = await render(o, theme, { map: useMap, cache: mapCache });
        if (my !== seq) return;
        blob = b; if (url) URL.revokeObjectURL(url);
        url = URL.createObjectURL(b); img.src = url; img.style.opacity = '';
      } catch (e) { if (my === seq) { img.alt = '圖片產生失敗，請再試一次'; img.style.opacity = ''; } }
    }
    function download() {
      if (!url) return;
      const a = document.createElement('a'); a.href = url; a.download = fname();
      document.body.appendChild(a); a.click(); a.remove();
    }
    host.addEventListener('click', async (e) => {
      const th = e.target.closest('[data-th]');
      if (th) { if (th.dataset.th !== theme) { theme = th.dataset.th; draw(); } return; }
      const bgb = e.target.closest('[data-bg]');
      if (bgb) { const m = bgb.dataset.bg === 'map'; if (m !== useMap) { useMap = m; draw(); } return; }
      const act = e.target.closest('[data-a]');
      if (!act || !blob) return;
      if (act.dataset.a === 'dl') { download(); return; }
      const file = new File([blob], fname(), { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file] }); } catch (err) { if (err.name !== 'AbortError') download(); }
      } else download();
    });
    draw();
  }

  RT.openShareImage = openShareImage;
  RT.renderShareImage = render; // 測試用
})();
