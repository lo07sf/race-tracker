/* 本機模擬 Apps Script 後端：直接執行 apps-script/Code.gs（不修改），
 * 把 SpreadsheetApp 等 Google 服務換成記憶體版本，並同時提供 dashboard 靜態檔。
 *
 *   node tools/mock-gas/server.js [port]          預設 8770
 *   http://127.0.0.1:8770/              → dashboard（config.js 的 EXEC_URL 自動改指向 /exec）
 *   POST /mock/sim?u=&t=&file=&from=&to=&pace=&end=&interval=&hold=   沿 GPX 產生 OwnTracks 位置（測試用）
 *   GET  /mock/dump                      看目前試算表內容
 */
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), vm = require('vm'), crypto = require('crypto');

const ROOT = path.resolve(__dirname, '../..');
const DASH = path.join(ROOT, 'dashboard');
const PORT = Number(process.argv[2] || 8770);

/* ───── Google 服務的記憶體替身 ───── */
class Range {
  constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr, nc }); }
  getValues() {
    const out = [];
    for (let i = 0; i < this.nr; i++) {
      const row = this.sh.rows[this.r - 1 + i] || [];
      out.push(Array.from({ length: this.nc }, (_, j) => { const v = row[this.c - 1 + j]; return v === undefined || v === null ? '' : v; }));
    }
    return out;
  }
  setValues(vals) {
    if (vals.length !== this.nr || vals.some((v) => v.length !== this.nc)) throw new Error('setValues 尺寸不符');
    vals.forEach((v, i) => {
      const ri = this.r - 1 + i;
      while (this.sh.rows.length <= ri) this.sh.rows.push([]);
      v.forEach((x, j) => { this.sh.rows[ri][this.c - 1 + j] = x instanceof Date ? x.toISOString() : x; });
    });
    return this;
  }
  clearContent() { for (let i = 0; i < this.nr; i++) { const row = this.sh.rows[this.r - 1 + i]; if (row) for (let j = 0; j < this.nc; j++) row[this.c - 1 + j] = ''; } return this; }
  setFontWeight() { return this; }
  setNumberFormat() { return this; }
}
class Sheet {
  constructor(name) { this.name = name; this.rows = []; }
  getRange(a, b, c, d) { return typeof a === 'string' ? new Range(this, 1, 1, 1, 1) : new Range(this, a, b, c || 1, d || 1); }
  getLastRow() { for (let i = this.rows.length - 1; i >= 0; i--) if ((this.rows[i] || []).some((v) => v !== '' && v != null)) return i + 1; return 0; }
  getMaxRows() { return Math.max(1000, this.rows.length); }
  deleteRows(start, n) { this.rows.splice(start - 1, n); }
  setFrozenRows() {}
}
const sheets = {};
const ss = { getSheetByName: (n) => sheets[n] || null, insertSheet: (n) => (sheets[n] = new Sheet(n)) };
const props = {}, cache = new Map();
const cacheGet = (k) => { const e = cache.get(k); if (!e) return null; if (e.exp < Date.now()) { cache.delete(k); return null; } return e.v; };
const triggers = [];
const ctx = {
  console,
  SpreadsheetApp: { getActiveSpreadsheet: () => ss },
  PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); }, deleteProperty: (k) => { delete props[k]; } }) },
  CacheService: { getScriptCache: () => ({
    get: cacheGet,
    put: (k, v, s) => cache.set(k, { v: String(v), exp: Date.now() + (s || 600) * 1000 }),
    getAll: (ks) => { const o = {}; ks.forEach((k) => { const v = cacheGet(k); if (v != null) o[k] = v; }); return o; },
    putAll: (o, s) => Object.keys(o).forEach((k) => cache.set(k, { v: String(o[k]), exp: Date.now() + (s || 600) * 1000 })),
    remove: (k) => cache.delete(k)
  }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  Utilities: {
    getUuid: () => crypto.randomUUID(),
    Charset: { UTF_8: 'UTF_8', US_ASCII: 'US_ASCII' },
    // 模擬 Apps Script：沒指定 charset 時非拉丁字元會變成 '?'（12/9 實測：同字數中文名撞號）
    computeHmacSha256Signature: (v, k, cs) => {
      const enc = (s) => (cs === 'UTF_8' ? Buffer.from(s, 'utf8') : Buffer.from(String(s).replace(/[^\x00-\xff]/g, '?'), 'latin1'));
      return Array.from(crypto.createHmac('sha256', enc(k)).update(enc(v)).digest()).map((b) => (b > 127 ? b - 256 : b));
    }
  },
  ScriptApp: {
    getProjectTriggers: () => triggers,
    newTrigger: (fn) => { const t = { getHandlerFunction: () => fn }; const ch = { timeBased: () => ch, everyDays: () => ch, atHour: () => ch, create: () => { triggers.push(t); return t; } }; return ch; }
  },
  ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => { const o = { s, setMimeType: () => o, getContent: () => s }; return o; } },
  Logger: { log: (...a) => console.log('[GAS]', ...a) }
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps-script', 'Code.gs'), 'utf8'), ctx, { filename: 'Code.gs' });
ctx.setup();

/* ───── 測試用：沿 GPX 產生位置 ───── */
function gpxPts(file) {
  const t = fs.readFileSync(path.join(DASH, 'course', path.basename(file)), 'utf8');
  const pts = [...t.matchAll(/lat="([\d.]+)" lon="([\d.]+)"/g)].map((m) => [+m[1], +m[2]]);
  let d = 0; return pts.map((p, i) => { if (i) d += ctx.hav_(pts[i - 1][0], pts[i - 1][1], p[0], p[1]); return { lat: p[0], lon: p[1], d }; });
}
function at(cp, d) {
  let i = cp.findIndex((p) => p.d >= d); if (i <= 0) return cp[Math.max(0, i)] || cp[cp.length - 1];
  const a = cp[i - 1], b = cp[i], f = (d - a.d) / (b.d - a.d || 1);
  return { lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f };
}
function simulate(q) {
  const cp = gpxPts(q.file);
  const total = cp[cp.length - 1].d;
  const from = Number(q.from || 0), to = Math.min(total, Number(q.to || total));
  const pace = Number(q.pace || 330), iv = Number(q.interval || 10), hold = Number(q.hold || 0);
  const n = Math.floor(((to - from) / 1000) * pace / iv);
  const end = Number(q.end || Date.now());
  const t0 = end - (n + hold) * iv * 1000;
  const items = [];
  for (let k = 0; k < hold; k++) { // 起跑前在起點後方 60 m 附近等待
    const p = at(cp, from);
    items.push({ _type: 'location', tst: Math.round((t0 + k * iv * 1000) / 1000), lat: p.lat - 0.0005 + (Math.random() - 0.5) * 0.0002, lon: p.lon + (Math.random() - 0.5) * 0.0002, acc: 8, vel: 0, batt: 95 });
  }
  for (let k = 0; k <= n; k++) {
    const d = from + (to - from) * (k / Math.max(1, n));
    const p = at(cp, d);
    const j = () => (Math.random() - 0.5) * 0.00006;
    items.push({ _type: 'location', tst: Math.round((t0 + (hold + k) * iv * 1000) / 1000), lat: p.lat + j(), lon: p.lon + j(), alt: 10, acc: 6, vel: Math.round(3600 / pace), batt: Math.max(5, 95 - Math.round(k / 60)) });
  }
  // 模擬的是「過去」那段跑步：把這次分享的建立時間往前推到它之前，否則會被後端當成手機佇列裡的舊資料丟掉
  // （要測試丟舊點本身時加 &stale=1，保留真實的建立時間）
  if (!q.stale) {
    const H = vm.runInContext('RUN_HEADERS', ctx), ci = H.indexOf('created');
    sheets.runners.rows.forEach((r) => { if (r[0] === q.u && Number(r[ci]) > t0 - 60e3) r[ci] = t0 - 60e3; });
  }
  for (let i = 0; i < items.length; i += 50) ctx.doPost({ parameter: { u: q.u, t: q.t }, postData: { contents: JSON.stringify(items.slice(i, i + 50)) } });
  return { ok: true, points: items.length, from: Math.round(from), to: Math.round(to), total: Math.round(total) };
}

/* ───── HTTP ───── */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.gpx': 'application/gpx+xml', '.png': 'image/png', '.svg': 'image/svg+xml' };
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const q = Object.fromEntries(u.searchParams);
  const send = (code, body, type) => { res.writeHead(code, { 'Content-Type': type || 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' }); res.end(body); };
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    try {
      if (u.pathname === '/exec') {
        const e = { parameter: q, postData: body ? { contents: body } : undefined };
        const out = req.method === 'POST' ? ctx.doPost(e) : ctx.doGet(e);
        return send(200, out.getContent());
      }
      if (u.pathname === '/mock/sim') return send(200, JSON.stringify(simulate(q)));
      if (u.pathname === '/mock/purge') { ctx.purge(); return send(200, '{"ok":true}'); }
      if (u.pathname === '/mock/dump') return send(200, JSON.stringify(Object.fromEntries(Object.entries(sheets).map(([k, s]) => [k, s.rows.slice(0, 60)])), null, 1));
      if (u.pathname === '/mock/age') { // 把某跑者的時間往回推（測試逾時）：?id=&ms=[&keys=started_at,gun]
        const sh = sheets.runners, H = vm.runInContext('RUN_HEADERS', ctx); // const 不會掛在 global 上
        const ks = q.keys ? String(q.keys).split(',') : ['updated', 'last_ts', 'created'];
        sh.rows.forEach((r) => { if (r[0] === q.id) ks.forEach((k) => { const i = H.indexOf(k); if (r[i]) r[i] = Number(r[i]) - Number(q.ms); }); });
        cache.clear(); return send(200, '{"ok":true}');
      }
      let f = decodeURIComponent(u.pathname);
      if (f === '/') f = '/index.html';
      const fp = path.join(DASH, path.normalize(f).replace(/^([/\\])+/, ''));
      if (!fp.startsWith(DASH) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) return send(404, 'not found', 'text/plain');
      let data = fs.readFileSync(fp);
      if (path.basename(fp) === 'config.js') data = Buffer.from(data.toString('utf8').replace(/EXEC_URL:\s*'[^']*'/, "EXEC_URL: '/exec'"));
      send(200, data, MIME[path.extname(fp)] || 'application/octet-stream');
    } catch (err) { console.error(err); send(500, JSON.stringify({ ok: false, error: String(err && err.stack || err) })); }
  });
}).listen(PORT, '127.0.0.1', () => console.log('mock GAS + dashboard: http://127.0.0.1:' + PORT + '/'));
