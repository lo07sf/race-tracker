/**
 * 路跑即時追蹤 — Google Sheet 後端（Apps Script Web App）
 *
 * 每位跑者以「名字＋生日」算出固定的跑者編號（HMAC，無法反推），並配一把個人金鑰 token。
 * 生日本身不儲存。一次分享＝一個 session；分享結束 12 小時後（每天 04:00 清理時）連同位置紀錄自動刪除。
 *
 * POST /exec?u=<id>&t=<token>          OwnTracks 回報位置（HTTP 模式）
 * POST /exec  body={action:'register', name, birthday, avatar, avatarImg, course, token?}   建立／接續跑者（接續須帶原金鑰）
 * POST /exec  body={action:'start'|'started'|'finish'|'resume'|'cancel', id, token}  變更分享狀態（started＝手動標記已起跑）
 * GET  /exec?r=<id>&after=<列號>       觀看頁輪詢：跑者狀態＋新位置點（&meta=1 只回狀態）
 * GET  /exec?action=ping                 健康檢查
 *
 * 狀態：ready（已建立，尚未按開始）→ waiting（比賽：等待跨過起跑線）→ running → finished
 *       自由跑按開始直接 running；任何時候可 cancel。
 *
 * 首次使用：在編輯器執行 setup()（建立分頁、密鑰與每日清理排程），再部署為網頁應用程式。
 * 注意：網址參數不可用 sid（Google 保留字）。
 */

const LOG_SHEET = 'log';
const LOG_HEADERS = ['received_at', 'rid', 'sess', 'ts', 'lat', 'lon', 'alt', 'spd', 'acc', 'batt'];
const RUN_SHEET = 'runners';
const RUN_HEADERS = ['id', 'name', 'avatar', 'avatar_img', 'mode', 'course_id', 'course_label',
  'start_lat', 'start_lon', 'finish_lat', 'finish_lon', 'official_m', 'gun',
  'token', 'sess', 'state', 'created', 'updated', 'started_at', 'finished_at', 'reason',
  'near_ts', 'last_ts', 'last_lat', 'last_lon', 'last_batt', 'dist_ts', 'dist_lat', 'dist_lon', 'run_dist', 'min_ds', 'min_ts'];
const NUM_FIELDS = ['start_lat', 'start_lon', 'finish_lat', 'finish_lon', 'official_m', 'gun', 'sess', 'created', 'updated',
  'started_at', 'finished_at', 'near_ts', 'last_ts', 'last_lat', 'last_lon', 'last_batt', 'dist_ts', 'dist_lat', 'dist_lon', 'run_dist', 'min_ds', 'min_ts'];
// 文字欄位：設成純文字格式，避免試算表把 0912、1/2、12e34 之類的名字或金鑰自動轉成數字／日期
const RUN_TEXT = ['id', 'name', 'avatar', 'avatar_img', 'mode', 'course_id', 'course_label', 'token', 'state', 'reason'];
const LOG_TEXT = ['rid'];

const KEEP_MS = 12 * 3600e3;        // 分享結束後保留 12 小時（每天 04:00 清理，實際在滿 12 小時後的下一次清理刪除）
const IDLE_END_MS = 20 * 60e3;      // 20 分鐘沒收到新位置（12/14 由 15 放寬：萬金石萬里隧道用走的約 10 分鐘＋手機延後補送） → 自動結束（Move 模式站著不動也會每 10 秒回報，所以等紅燈不會觸發）
const READY_EXPIRE_MS = 12 * 3600e3; // 按了開始卻一直沒收到位置 → 12 小時後結束
const AUTO_RESUME_MS = 2 * 3600e3;  // 因逾時被結束後，這段時間內又收到新位置 → 自動恢復分享（比賽日網路塞住的保險）
// 上限（使用者決定，12/10）：手機一直開著 Move 模式又沒按結束時，分享不會永遠進行、資料不會一直長
const MAX_RUN_MS = 6 * 3600e3;      // 跑步中：從起跑算超過 6 小時 → 自動結束（reason='limit'，不會自動恢復）
                                    // 等待起跑：從鳴槍（沒有鳴槍時間就從建立）算超過 6 小時 → 自動結束
const READY_DROP_MS = 30 * 60e3;    // 建立後 30 分鐘還沒按開始 → 當作誤觸，每日清理時刪除
const FORMULA_RE = /^[=+\-@]/;      // 試算表公式開頭字元：使用者輸入的文字不能以這些開頭
const STALE_MS = 10 * 60e3;        // 比這次分享建立時間還早 10 分鐘以上的點＝手機佇列裡的舊資料，直接丟掉
const GUN_EARLY_MS = 30 * 60e3;     // 鳴槍前 30 分鐘以前的移動不算起跑
const NEAR_START_M = 120;           // 起跑線附近
const LEAVE_START_M = 300;          // 離開起跑線這麼遠 → 判定已起跑
const FALLBACK_NEAR_M = 1000;       // 保險：起點座標有誤差時，鳴槍後曾到過起點這麼近的範圍內…
const FALLBACK_LEAVE_M = 500;       // …之後又比最接近時遠離這麼多 → 也判定已起跑（起跑時間＝最接近起點的時刻）
const FINISH_M = 100;               // 終點附近
const FINISH_FRAC = 0.85;           // 至少跑了官方距離的 85% 才可能是抵達終點（避免路線中途經過終點）
const MAX_ACC_M = 50;               // 精度太差的點不用於起跑／距離判斷
const MAX_SPEED_MS = 9;             // 兩點間超過此速度視為飄點
const DEDUPE_TTL_SEC = 21600;
const GET_CACHE_SEC = 5;
const MAX_AVATAR = 45000;           // 自拍頭像 dataURL 上限（儲存格上限 50,000 字元）

/* ───────────── 初始化 ───────────── */

function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  [[LOG_SHEET, LOG_HEADERS], [RUN_SHEET, RUN_HEADERS]].forEach(function (x) {
    const sh = ss.getSheetByName(x[0]) || ss.insertSheet(x[0]);
    sh.getRange(1, 1, 1, x[1].length).setValues([x[1]]).setFontWeight('bold');
    sh.setFrozenRows(1);
  });
  ss.getSheetByName(LOG_SHEET).getRange('D:D').setNumberFormat('0');
  textCols_(ss.getSheetByName(RUN_SHEET), RUN_HEADERS, RUN_TEXT);
  textCols_(ss.getSheetByName(LOG_SHEET), LOG_HEADERS, LOG_TEXT);
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('SECRET')) props.setProperty('SECRET', Utilities.getUuid() + Utilities.getUuid());
  if (!props.getProperty('EPOCH')) props.setProperty('EPOCH', '1');
  const has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'purge'; });
  if (!has) ScriptApp.newTrigger('purge').timeBased().everyDays(1).atHour(4).create();
  Logger.log('完成：已建立 log / runners 分頁、密鑰與每日 04:00 清理排程。接著請「部署 → 管理部署作業 → 編輯 → 新版本」。');
}

/* ───────────── 入口 ───────────── */

function doPost(e) {
  const p = (e && e.parameter) || {};
  const body = parseBody_(e);
  if (p.u) return ownTracks_(String(p.u), String(p.t || ''), body);
  const act = body && body.action;
  if (act === 'register') return json_(register_(body));
  if (/^(start|started|finish|resume|cancel)$/.test(act)) return json_(changeState_(act, body));
  return json_({ ok: false, error: 'bad_action' });
}

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.action === 'ping') return json_({ ok: true, now: Date.now() });
  if (p.r) return text_(read_(String(p.r), p));
  return json_({ ok: false, error: 'bad_request' });
}

/* ───────────── 跑者：建立／狀態 ───────────── */

function register_(b) {
  const name = String(b.name || '').replace(/\s+/g, ' ').trim().normalize('NFC');
  const bday = String(b.birthday || '');
  if (!name || name.length > 20) return { ok: false, error: 'bad_name' };
  // 試算表會把 = + - @ 開頭的文字當公式執行（例如 =N2 可讀到別人的金鑰）→ 一律拒絕
  if (FORMULA_RE.test(name)) return { ok: false, error: 'bad_name_char' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(bday) || isNaN(Date.parse(bday)) || Date.parse(bday) > Date.now() || bday < '1900-01-01') {
    return { ok: false, error: 'bad_birthday' };
  }
  const avatar = /^(cheetah|tiger|horse|antelope|corgi|cat|rabbit|penguin|turtle|snail|drunk|wolf|selfie)$/.test(b.avatar) ? b.avatar : 'turtle';
  let avatarImg = '';
  if (avatar === 'selfie') {
    avatarImg = String(b.avatarImg || '');
    if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(avatarImg) || avatarImg.length > MAX_AVATAR) {
      return { ok: false, error: 'bad_avatar' };
    }
  }
  const c = b.course;
  let course = null;
  if (c && c.id) {
    if (!/^[a-z0-9_]{1,40}$/.test(String(c.id))) return { ok: false, error: 'bad_course' }; // 例：tpe2026_42k
    course = {
      id: String(c.id), label: String(c.label || '').slice(0, 60).replace(/^[=+\-@\s]+/, ''),
      start_lat: num_(c.start && c.start[0]), start_lon: num_(c.start && c.start[1]),
      finish_lat: num_(c.finish && c.finish[0]), finish_lon: num_(c.finish && c.finish[1]),
      official_m: num_(c.official_m), gun: num_(c.gun)
    };
    if (course.start_lat === '' || course.finish_lat === '' || !(course.official_m > 0)) return { ok: false, error: 'bad_course' };
  }

  const id = makeId_(name, bday);
  return withLock_(function () {
    const now = Date.now();
    let r = findRunner_(id);
    if (r) checkTimeout_(r, now);
    // 金鑰綁手機：只有帶著原本金鑰（同一支手機的瀏覽器有存）才能接續；光知道名字＋生日拿不到金鑰
    const mine = !!(r && b.token && String(b.token) === r.token);
    if (r && (r.state === 'waiting' || r.state === 'running')) {
      if (!mine) { saveIfDirty_(r); return { ok: false, error: 'in_use' }; } // 別支手機不能接手進行中的分享
      return { ok: true, id: id, token: r.token, resumed: true, runner: public_(r) }; // 分享進行中 → 直接接續，賽道不變
    }
    if (!r) r = { id: id, token: randomToken_(), sess: 0, _row: 0 };
    else if (!mine) r.token = randomToken_(); // 沒帶對金鑰 → 換新金鑰，舊的（含已匯入 OwnTracks 的）全部失效
    blankSession_(r);
    r.sess = (Number(r.sess) || 0) + 1;
    r.created = now; // 這次分享（session）的建立時間：更早的舊點不收（見 ownTracks_）
    r.name = name; r.avatar = avatar; r.avatar_img = avatarImg;
    r.mode = course ? 'race' : 'free';
    const cv = course || {};
    r.course_id = course ? cv.id : ''; r.course_label = course ? cv.label : '';
    ['start_lat', 'start_lon', 'finish_lat', 'finish_lon', 'official_m', 'gun'].forEach(function (k) { r[k] = course ? cv[k] : ''; });
    r.state = 'ready'; r.updated = now;
    saveRunner_(r);
    return { ok: true, id: id, token: r.token, runner: public_(r) };
  });
}

function changeState_(act, b) {
  return withLock_(function () {
    const r = findRunner_(String(b.id || ''));
    if (!r || String(b.token || '') !== r.token) return { ok: false, error: 'unauthorized' };
    const now = Date.now();
    checkTimeout_(r, now);
    if (act === 'start') {
      if (r.state !== 'ready' && r.state !== 'waiting' && r.state !== 'running') return { ok: false, error: 'bad_state', runner: public_(r) };
      if (r.state === 'ready') {
        if (r.mode === 'free') { r.state = 'running'; r.started_at = now; }
        else r.state = 'waiting';
      }
    } else if (act === 'started') { // 自動偵測失靈時，跑者手動標記「我已經起跑了」
      if (r.state !== 'waiting') return { ok: true, runner: public_(r) };
      const g = Number(r.gun) || 0;
      // 若剛才確實經過起點附近，以最接近起點的時刻當起跑；否則用按下的時間
      const t = r.min_ts && r.min_ds <= FALLBACK_NEAR_M && r.min_ts >= g - 5 * 60e3 && now - r.min_ts < 30 * 60e3 ? r.min_ts : now;
      startRun_(r, t, { ts: Number(r.last_ts) || now, lat: r.last_lat, lon: r.last_lon });
    } else if (act === 'finish') {
      if (r.state !== 'waiting' && r.state !== 'running') return { ok: true, runner: public_(r) };
      r.state = 'finished'; r.finished_at = now; r.reason = 'manual';
    } else if (act === 'resume') {
      if (r.state !== 'finished') return { ok: true, runner: public_(r) };
      r.state = r.started_at ? 'running' : 'waiting'; r.finished_at = ''; r.reason = '';
    } else if (act === 'cancel') {
      r.state = 'cancelled'; r.reason = 'cancel';
    }
    r.updated = now;
    saveRunner_(r);
    return { ok: true, runner: public_(r) };
  });
}

/* ───────────── OwnTracks 回報 ───────────── */

function ownTracks_(id, token, body) {
  const raw = Array.isArray(body) ? body : [body];
  const locs = raw.filter(function (it) { return it && it._type === 'location' && it.tst; })
    .map(function (it) {
      return { ts: toMs_(it.tst), lat: num_(it.lat), lon: num_(it.lon), alt: num_(it.alt),
        spd: it.vel === undefined || it.vel === '' ? '' : Number(it.vel) / 3.6, acc: num_(it.acc), batt: num_(it.batt) };
    })
    .filter(function (q) { return q.ts && q.lat !== '' && q.lon !== ''; })
    .sort(function (a, b) { return a.ts - b.ts; });

  withLock_(function () {
    const r = findRunner_(id);
    if (!r || token !== r.token) return;
    const now = Date.now();
    // 收到資料＝手機還活著，這裡不做逾時判斷（斷訊很久後補傳也不會被誤判結束）；逾時交給讀取與每日清理
    if (r.state === 'cancelled') return;
    // 因「太久沒收到位置」被自動結束，但手機又送來結束之後的新位置 → 其實還在跑（例如起跑區網路塞住），自動恢復分享
    // （跑者自己按結束、抵達終點的自動完賽不恢復；逾時超過 AUTO_RESUME_MS 也不恢復，避免隔天開 OwnTracks 把舊分享叫回來）
    if (r.state === 'finished' && r.reason === 'timeout' && now - (Number(r.updated) || 0) < AUTO_RESUME_MS &&
        locs.some(function (q) { return q.ts > (Number(r.finished_at) || 0); })) {
      r.state = r.started_at ? 'running' : 'waiting'; r.finished_at = ''; r.reason = ''; r._dirty = true;
    }
    limitRun_(r, now); // 超過 6 小時上限 → 這次就結束，之後的點不再記錄
    // 已結束：只補收「開始～結束之間」晚到的點（手機佇列塞車時，按結束後才送到），不再推進狀態
    const late = r.state === 'finished';
    const lo = late ? Number(r.started_at) || Infinity : (Number(r.created) || 0) - STALE_MS;
    const hi = late ? Number(r.finished_at) || 0 : Infinity;
    const use = locs.filter(function (q) { return q.ts >= lo && q.ts <= hi; });
    if (!use.length) return;

    const cache = CacheService.getScriptCache();
    const keys = use.map(function (q) { return 'ts_' + id + '_' + r.sess + '_' + q.ts; });
    const seen = cache.getAll(keys);
    const rows = [], fresh = {};
    use.forEach(function (q, i) {
      if (seen[keys[i]] || fresh[keys[i]]) return;
      fresh[keys[i]] = '1';
      rows.push([new Date(now), id, r.sess, q.ts, q.lat, q.lon, q.alt, q.spd, q.acc, q.batt]);
      if (!late) step_(r, q);
    });
    if (rows.length) {
      const sh = sheet_(LOG_SHEET, LOG_HEADERS);
      sh.getRange(sh.getLastRow() + 1, 1, rows.length, LOG_HEADERS.length).setValues(rows);
      cache.putAll(fresh, DEDUPE_TTL_SEC);
      r.updated = now;
      r._dirty = true;
    }
    saveIfDirty_(r);
  });
  return text_('[]'); // OwnTracks 預期回應為 JSON 陣列
}

/** 依一個新位置推進跑者狀態：起跑偵測、距離累計、抵達終點 */
function step_(r, q) {
  if (!(q.ts > (Number(r.last_ts) || 0))) return; // 補傳的舊點只存紀錄，不影響狀態
  r.last_ts = q.ts; r.last_lat = q.lat; r.last_lon = q.lon;
  if (q.batt !== '') r.last_batt = q.batt;
  const good = q.acc === '' || q.acc <= MAX_ACC_M;
  if (!good) return;

  if (r.state === 'waiting' && r.mode === 'race') {
    if (r.gun && q.ts < r.gun - GUN_EARLY_MS) return; // 太早，可能是熱身或走去寄物
    const ds = hav_(q.lat, q.lon, r.start_lat, r.start_lon);
    if (r.min_ds === '' || ds < r.min_ds) { r.min_ds = ds; r.min_ts = q.ts; }
    if (ds <= NEAR_START_M) r.near_ts = q.ts;
    else if (ds >= LEAVE_START_M && r.near_ts) {
      startRun_(r, r.near_ts, q); // 最後一次在起跑線附近的時間 ≈ 跨線時間
    } else if ((!r.gun || q.ts >= r.gun) && r.min_ds <= FALLBACK_NEAR_M && ds >= r.min_ds + FALLBACK_LEAVE_M) {
      startRun_(r, r.min_ts, q); // 保險：起點座標與實際起跑線有落差
    }
    return;
  }
  if (r.state !== 'running' || q.ts < (Number(r.started_at) || 0)) return;
  if (r.dist_ts) {
    const d = hav_(r.dist_lat, r.dist_lon, q.lat, q.lon), dt = (q.ts - r.dist_ts) / 1000;
    if (dt <= 0 || d / dt > MAX_SPEED_MS) return; // 飄點
    r.run_dist = (Number(r.run_dist) || 0) + d;
  }
  r.dist_ts = q.ts; r.dist_lat = q.lat; r.dist_lon = q.lon;
  if (r.mode === 'race' && r.official_m && r.run_dist >= FINISH_FRAC * r.official_m &&
      hav_(q.lat, q.lon, r.finish_lat, r.finish_lon) <= FINISH_M) {
    r.state = 'finished'; r.finished_at = q.ts; r.reason = 'auto';
  }
}

/** 切換成比賽中：t＝起跑時間；q＝目前位置（距離從起點直線距離開始累計） */
function startRun_(r, t, q) {
  r.state = 'running'; r.started_at = t; r.finished_at = ''; r.reason = '';
  if (q && q.lat !== '' && q.lat != null) {
    r.dist_ts = q.ts; r.dist_lat = q.lat; r.dist_lon = q.lon;
    r.run_dist = r.start_lat !== '' ? hav_(q.lat, q.lon, r.start_lat, r.start_lon) : 0;
  } else { r.dist_ts = ''; r.dist_lat = ''; r.dist_lon = ''; r.run_dist = 0; }
}

/** 太久沒有新位置 → 自動結束分享。
 *  「多久沒動」看後端最後一次收到資料／狀態變更的時間（updated），不只看定位本身的時間：
 *  手機佇列補傳的舊點時間很早，但只要還在送就代表手機活著，不應該被判定結束。 */
/** 超過時間上限 → 結束（收到位置時也會檢查，所以手機一直送點也停得下來） */
function limitRun_(r, now) {
  if (r.state === 'running' && Number(r.started_at) && now - Number(r.started_at) > MAX_RUN_MS) {
    const cap = Number(r.started_at) + MAX_RUN_MS;
    r.finished_at = Math.min(Number(r.last_ts) || cap, cap);
  } else if (r.state === 'waiting' && now - (Number(r.gun) || Number(r.created) || now) > MAX_RUN_MS) {
    r.finished_at = now;
  } else return false;
  r.state = 'finished'; r.reason = 'limit'; r.updated = now; r._dirty = true;
  return true;
}

function checkTimeout_(r, now) {
  if (r.state !== 'waiting' && r.state !== 'running') return;
  if (limitRun_(r, now)) return;
  const alive = Math.max(Number(r.last_ts) || 0, Number(r.updated) || 0);
  if (r.last_ts ? now - alive > IDLE_END_MS : now - r.updated > READY_EXPIRE_MS) {
    r.state = 'finished'; r.reason = 'timeout'; r.updated = now; r._dirty = true;
    r.finished_at = Math.max(Number(r.last_ts) || 0, Number(r.started_at) || 0) || alive;
  }
}

/* ───────────── 讀取（觀看頁／設定頁輪詢） ───────────── */

function read_(id, p) {
  const after = Math.max(1, parseInt(p.after || '1', 10) || 1);
  const metaOnly = p.meta === '1';
  const cache = CacheService.getScriptCache();
  const ver = cache.get('v_' + id) || '0'; // 跑者資料一變動版本就變，快取立即失效
  const ck = 'g_' + id + '_' + ver + '_' + after + (metaOnly ? '_m' : '');
  const hit = cache.get(ck);
  if (hit) return hit;

  let r = findRunner_(id);
  if (!r) return JSON.stringify({ ok: false, error: 'not_found' });
  const now = Date.now();
  if ((r.state === 'waiting' || r.state === 'running')) {
    const probe = Object.assign({}, r);
    checkTimeout_(probe, now);
    if (probe._dirty) r = withLock_(function () { const x = findRunner_(id); checkTimeout_(x, Date.now()); saveIfDirty_(x); return x; });
  }

  const sh = sheet_(LOG_SHEET, LOG_HEADERS);
  const last = sh.getLastRow();
  let points = [];
  if (!metaOnly && r.state !== 'cancelled' && r.state !== 'ready' && last > after) {
    const vals = sh.getRange(after + 1, 1, last - after, LOG_HEADERS.length).getValues();
    const sess = Number(r.sess), fin = Number(r.finished_at) || Infinity;
    points = vals.filter(function (v) { return String(v[1]) === id && Number(v[2]) === sess && Number(v[3]) <= fin; })
      .map(function (v) { return { ts: v[3], lat: v[4], lon: v[5], alt: nul_(v[6]), spd: nul_(v[7]), acc: nul_(v[8]), batt: nul_(v[9]) }; });
  }
  const epoch = Number(PropertiesService.getScriptProperties().getProperty('EPOCH') || 1);
  const out = JSON.stringify({ ok: true, now: now, epoch: epoch, cursor: last, runner: public_(r), points: points });
  if (out.length < 90000) cache.put(ck, out, GET_CACHE_SEC);
  return out;
}

/** 對外公開的跑者資料（不含 token 與內部欄位） */
function public_(r) {
  return {
    id: r.id, name: r.name, avatar: r.avatar, avatarImg: r.avatar_img || null, mode: r.mode, sess: Number(r.sess),
    course: r.mode === 'race' ? { id: r.course_id, label: r.course_label, official_m: r.official_m, gun: r.gun || null } : null,
    state: r.state, startedAt: r.started_at || null, finishedAt: r.finished_at || null, reason: r.reason || null,
    // 只給「最後收到定位的時間」，不給經緯度：按開始前不能從 API 看出人在哪（位置只透過開始後的軌跡點公開）
    lastTs: r.last_ts || null, batt: nul_(r.last_batt),
    runDist: Math.round(Number(r.run_dist) || 0)
  };
}

/* ───────────── 每日清理（setup() 會建立 04:00 排程） ───────────── */

function purge() {
  withLock_(function () {
    const now = Date.now();
    const rs = sheet_(RUN_SHEET, RUN_HEADERS);
    const keep = [], alive = {};
    loadRunners_().forEach(function (r) {
      checkTimeout_(r, now);
      const active = r.state === 'waiting' || r.state === 'running' || (r.state === 'ready' && now - (Number(r.created) || 0) < READY_DROP_MS);
      const recent = (r.state === 'finished' || r.state === 'cancelled') && now - r.updated < KEEP_MS;
      if (active || recent) { keep.push(r); alive[r.id] = Number(r.sess); }
    });
    rewrite_(rs, RUN_HEADERS, keep.map(toRow_));

    const ls = sheet_(LOG_SHEET, LOG_HEADERS);
    const n = ls.getLastRow() - 1;
    const rows = n > 0 ? ls.getRange(2, 1, n, LOG_HEADERS.length).getValues() : [];
    const kept = rows.filter(function (v) { return alive[String(v[1])] === Number(v[2]); });
    if (kept.length !== rows.length) {
      rewrite_(ls, LOG_HEADERS, kept);
      const props = PropertiesService.getScriptProperties();
      props.setProperty('EPOCH', String(Number(props.getProperty('EPOCH') || 1) + 1)); // 列號變了，通知前端重抓
    }
    Logger.log('清理完成：保留跑者 ' + keep.length + ' 位、位置 ' + kept.length + ' 筆（刪除 ' + (rows.length - kept.length) + ' 筆）');
  });
}

function rewrite_(sh, headers, rows) {
  const last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, headers.length).clearContent();
  if (rows.length) sh.getRange(2, 1, rows.length, headers.length).setValues(rows);
  if (sh.getMaxRows() > rows.length + 50) sh.deleteRows(rows.length + 2, sh.getMaxRows() - rows.length - 50);
}

/* ───────────── 測試（在編輯器直接執行） ───────────── */

function testFlow() {
  const reg = register_({ name: '測試跑者', birthday: '1990-05-12', avatar: 'corgi', course: null });
  Logger.log(JSON.stringify(reg));
  Logger.log(JSON.stringify(changeState_('start', { id: reg.id, token: reg.token })));
  const t = Math.floor(Date.now() / 1000);
  ownTracks_(reg.id, reg.token, [
    { _type: 'location', tst: t - 20, lat: 25.0330, lon: 121.5654, acc: 5, vel: 10, batt: 90 },
    { _type: 'location', tst: t - 10, lat: 25.0335, lon: 121.5660, acc: 5, vel: 10, batt: 90 }
  ]);
  Logger.log(read_(reg.id, { after: '1' }));
}

/* ───────────── 試算表存取 ───────────── */

function sheet_(name, headers) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.setFrozenRows(1);
    textCols_(sh, headers, name === RUN_SHEET ? RUN_TEXT : LOG_TEXT);
  }
  return sh;
}

function textCols_(sh, headers, names) {
  names.forEach(function (h) { const i = headers.indexOf(h); if (i >= 0) sh.getRange(1, i + 1, sh.getMaxRows(), 1).setNumberFormat('@'); });
}

function loadRunners_() {
  const sh = sheet_(RUN_SHEET, RUN_HEADERS);
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, RUN_HEADERS.length).getValues().map(function (v, i) {
    const r = { _row: i + 2 };
    RUN_HEADERS.forEach(function (h, j) { r[h] = v[j]; });
    NUM_FIELDS.forEach(function (h) { r[h] = r[h] === '' ? '' : Number(r[h]); });
    r.id = String(r.id); r.token = String(r.token); r.name = String(r.name);
    return r;
  }).filter(function (r) { return r.id; });
}

function findRunner_(id) {
  if (!id) return null;
  return loadRunners_().find(function (r) { return r.id === id; }) || null;
}

function toRow_(r) { return RUN_HEADERS.map(function (h) { return r[h] === undefined || r[h] === null ? '' : r[h]; }); }

function saveRunner_(r) {
  const sh = sheet_(RUN_SHEET, RUN_HEADERS);
  if (!r._row) r._row = sh.getLastRow() + 1;
  sh.getRange(r._row, 1, 1, RUN_HEADERS.length).setValues([toRow_(r)]);
  r._dirty = false;
  CacheService.getScriptCache().put('v_' + r.id, String(Date.now()) + Math.random().toString(36).slice(2, 6), DEDUPE_TTL_SEC);
}

function saveIfDirty_(r) { if (r && r._dirty) saveRunner_(r); }

function blankSession_(r) {
  ['started_at', 'finished_at', 'reason', 'near_ts', 'last_ts', 'last_lat', 'last_lon', 'last_batt',
    'dist_ts', 'dist_lat', 'dist_lon', 'min_ds', 'min_ts'].forEach(function (k) { r[k] = ''; });
  r.run_dist = 0;
}

/* ───────────── 工具函式 ───────────── */

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

/** 名字＋生日 → 10 碼跑者編號（以伺服器密鑰做 HMAC，無法從編號反推生日） */
function makeId_(name, bday) {
  const secret = PropertiesService.getScriptProperties().getProperty('SECRET');
  if (!secret) throw new Error('尚未執行 setup()');
  // 一定要指定 UTF-8：不指定時中文字全被當成同一個字元，「回辦公室」和「走路回家」（同生日、同字數）
  // 會算出同一個編號，後來的人會接手前一個人的分享（12/9 實測發現）
  const sig = Utilities.computeHmacSha256Signature(name.toLowerCase() + '|' + bday, secret, Utilities.Charset.UTF_8);
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  let s = '';
  for (let i = 0; i < 10; i++) s += abc[(sig[i] & 0xff) % abc.length];
  return s;
}

function hav_(la1, lo1, la2, lo2) {
  const R = 6371000, rad = Math.PI / 180;
  const a = Math.sin((la2 - la1) * rad / 2) ** 2 + Math.cos(la1 * rad) * Math.cos(la2 * rad) * Math.sin((lo2 - lo1) * rad / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

function parseBody_(e) {
  if (e && e.postData && e.postData.contents) {
    try { return JSON.parse(e.postData.contents); } catch (err) { /* 非 JSON */ }
  }
  return {};
}

/** 秒或毫秒都接受，一律轉成毫秒 */
function toMs_(v) {
  const n = num_(v);
  if (n === '') return 0;
  return n < 1e12 ? Math.round(n * 1000) : Math.round(n);
}

function num_(v) {
  if (v === null || v === undefined || v === '') return '';
  const n = parseFloat(v);
  return isNaN(n) ? '' : n;
}

function nul_(v) { return v === '' || v === undefined ? null : v; }

function randomToken_() { return Utilities.getUuid().replace(/-/g, '').slice(0, 16); }

function json_(obj) { return text_(JSON.stringify(obj)); }

function text_(s) { return ContentService.createTextOutput(s).setMimeType(ContentService.MimeType.JSON); }
