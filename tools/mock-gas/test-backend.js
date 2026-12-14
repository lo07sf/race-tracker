/* 後端流程測試：先啟動 server.js，再執行 node tools/mock-gas/test-backend.js [port] */
'use strict';
const BASE = 'http://127.0.0.1:' + (process.argv[2] || 8770);
const post = (q, body) => fetch(BASE + '/exec' + q, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body) }).then((r) => r.text()).then((t) => { try { return JSON.parse(t); } catch { return t; } });
const get = (q) => fetch(BASE + '/exec' + q).then((r) => r.json());
const sim = (q) => fetch(BASE + '/mock/sim?' + new URLSearchParams(q)).then((r) => r.json());
let fails = 0;
const check = (name, cond, extra) => { console.log((cond ? '  ✓ ' : '  ✗ ') + name + (cond ? '' : '  ← ' + JSON.stringify(extra))); if (!cond) fails++; };

(async () => {
  const course = (id, start, finish, off, gun) => ({ id, label: id, start, finish, official_m: off, gun });
  // tpe2026_42k 起終點（取自 GPX 首尾點）
  const gpx = await (await fetch(BASE + '/course/tpe2026_42k.gpx')).text();
  const pts = [...gpx.matchAll(/lat="([\d.]+)" lon="([\d.]+)"/g)].map((m) => [+m[1], +m[2]]);
  const S = pts[0], F = pts[pts.length - 1];

  console.log('1. 輸入檢查');
  check('名字空白 → bad_name', (await post('', { action: 'register', name: ' ', birthday: '1990-05-12' })).error === 'bad_name');
  check('生日格式錯 → bad_birthday', (await post('', { action: 'register', name: 'A', birthday: '19900512' })).error === 'bad_birthday');
  check('未來生日 → bad_birthday', (await post('', { action: 'register', name: 'A', birthday: '2999-01-01' })).error === 'bad_birthday');

  console.log('2. 比賽模式：建立 → 開始 → 等待 → 跨線起跑 → 抵達終點自動完賽');
  const reg = await post('', { action: 'register', name: '小明', birthday: '1990-05-12', avatar: 'cheetah', course: course('tpe2026_42k', S, F, 42195, Date.now() - 3600e3) });
  check('register ok、state=ready、10 碼編號', reg.ok && reg.runner.state === 'ready' && /^[a-z2-9]{10}$/.test(reg.id), reg);
  const again = await post('', { action: 'register', name: ' 小明 ', birthday: '1990-05-12', avatar: 'cheetah', course: null, token: reg.token });
  check('同名同生日＋帶原金鑰 → 同編號、同 token', again.id === reg.id && again.token === reg.token, again);
  const other = await post('', { action: 'register', name: '小明', birthday: '1990-05-12', avatar: 'cheetah', course: null });
  check('同名同生日但沒帶金鑰 → 同編號、換新 token', other.id === reg.id && other.token && other.token !== reg.token, other);
  check('換新後舊 token 失效', (await post('', { action: 'start', id: reg.id, token: reg.token })).error === 'unauthorized');
  // 時間軸：鳴槍 4 小時前；會場等待＋前 10 km 在 148～90 分鐘前；後 33 km（6.7 m/s，低於 9 m/s 上限）在 83～1 分鐘前
  const reg2 = await post('', { action: 'register', name: '小明', birthday: '1990-05-12', avatar: 'cheetah', course: course('tpe2026_42k', S, F, 42195, Date.now() - 4 * 3600e3), token: other.token });
  const { id, token } = reg2;
  check('錯誤 token 不能開始', (await post('', { action: 'start', id, token: 'x' })).error === 'unauthorized');
  const st = await post('', { action: 'start', id, token });
  check('開始 → waiting', st.runner.state === 'waiting', st);
  const steal = await post('', { action: 'register', name: '小明', birthday: '1990-05-12', avatar: 'cheetah', course: null });
  check('分享進行中，別支手機（沒金鑰）註冊 → in_use、拿不到 token', steal.error === 'in_use' && !steal.token, steal);
  const steal2 = await post('', { action: 'register', name: '小明', birthday: '1990-05-12', avatar: 'cheetah', course: null, token: 'guess' });
  check('分享進行中，亂猜金鑰 → in_use', steal2.error === 'in_use', steal2);
  const mineAgain = await post('', { action: 'register', name: '小明', birthday: '1990-05-12', avatar: 'cheetah', course: null, token });
  check('分享進行中，同一支手機（帶原金鑰）→ 接續、token 不變', mineAgain.ok && mineAgain.resumed && mineAgain.token === token, mineAgain);
  check('ready 時讀取不回位置點', (await get('?r=' + id)).points.length === 0);
  await sim({ u: id, t: 'wrongtoken', file: 'tpe2026_42k.gpx', to: 2000, end: Date.now() - 3600e3 });
  check('錯誤 token 的位置不寫入', (await get('?r=' + id)).points.length === 0);
  // 會場等待 20 筆 → 跑 10 km
  const now = Date.now();
  await sim({ u: id, t: token, file: 'tpe2026_42k.gpx', from: 0, to: 10000, pace: 330, hold: 20, end: now - 90 * 60e3 });
  let g = await get('?r=' + id + '&after=1');
  check('跨線後 → running、有 startedAt', g.runner.state === 'running' && g.runner.startedAt > 0, g.runner);
  check('累計距離約 10 km（9.5–10.8）', g.runner.runDist > 9500 && g.runner.runDist < 10800, g.runner.runDist);
  check('位置點有回傳', g.points.length > 100, g.points.length);
  const cursor = g.cursor;
  // 繼續跑到終點
  await sim({ u: id, t: token, file: 'tpe2026_42k.gpx', from: 10000, to: 43000, pace: 150, end: now - 60e3 });
  g = await get('?r=' + id + '&after=' + cursor);
  check('抵達終點 → finished（auto）', g.runner.state === 'finished' && g.runner.reason === 'auto', g.runner);
  check('增量讀取只回新點', g.points.length > 0 && g.points.every((p) => p.ts > 0), g.points.length);
  const fin = g.runner.finishedAt;
  await sim({ u: id, t: token, file: 'tpe2026_42k.gpx', from: 42000, to: 42195, pace: 600, end: Date.now() });
  g = await get('?r=' + id + '&after=1');
  check('完賽後的位置不再記錄／不回傳', g.points.every((p) => p.ts <= fin), g.points.length);
  const rs = await post('', { action: 'resume', id, token });
  check('「按錯了」恢復 → running', rs.runner && rs.runner.state === 'running', rs);
  check('手動完賽 → finished（manual）', (await post('', { action: 'finish', id, token })).runner.reason === 'manual');
  const rr = await post('', { action: 'register', name: '小明', birthday: '1990-05-12', avatar: 'turtle', course: null });
  check('完賽後重新建立 → 新 session、自由跑、換新 token', rr.runner.sess === reg2.runner.sess + 1 && rr.runner.mode === 'free' && rr.token !== token, rr.runner);
  const pt = () => [{ _type: 'location', tst: Math.floor(Date.now() / 1000), lat: 25.03, lon: 121.56, acc: 5, batt: 80 }];
  await post('?u=' + id + '&t=' + token, pt());
  check('舊 token 送來的位置不再收', !(await get('?r=' + id + '&meta=1')).runner.lastTs);
  await post('?u=' + id + '&t=' + rr.token, pt());
  check('新 token 送來的位置照收', !!(await get('?r=' + id + '&meta=1')).runner.lastTs);
  check('回傳的跑者資料沒有經緯度', !('lastLat' in rr.runner) && !('lastLon' in rr.runner), Object.keys(rr.runner));
  check('新 session 看不到舊位置', (await get('?r=' + id + '&after=1')).points.length === 0);

  console.log('2b. 起跑偵測保險');
  // GPX 起點與實際起跑線差 400 m（往北偏）：主規則（120 m 內）偵測不到，靠保險規則
  const off = [S[0] + 0.0036, S[1]];
  const fb = await post('', { action: 'register', name: '偏移', birthday: '1992-02-02', avatar: 'wolf', course: course('tpe2026_42k', off, F, 42195, Date.now() - 4 * 3600e3) });
  await post('', { action: 'start', id: fb.id, token: fb.token });
  const tEnd = Date.now() - 60e3;
  await sim({ u: fb.id, t: fb.token, file: 'tpe2026_42k.gpx', from: 0, to: 5000, pace: 330, hold: 20, end: tEnd });
  g = await get('?r=' + fb.id + '&meta=1');
  const crossAt = tEnd - (Math.floor(5 * 330 / 10)) * 10e3; // 模擬中離開會場、開始跑的時間
  check('起點偏 400 m → 保險規則判定起跑', g.runner.state === 'running', g.runner);
  check('起跑時間 ≈ 最接近起點的時刻（誤差 < 2 分鐘）', g.runner.startedAt && Math.abs(g.runner.startedAt - crossAt) < 120e3, [g.runner.startedAt, crossAt]);
  // 手動「我已經起跑了」
  const mn = await post('', { action: 'register', name: '手動', birthday: '1993-03-03', avatar: 'corgi', course: course('tpe2026_21k', S, F, 21097.5, Date.now() + 3600e3) });
  await post('', { action: 'start', id: mn.id, token: mn.token });
  check('手動起跑：錯誤 token 被拒', (await post('', { action: 'started', id: mn.id, token: 'x' })).error === 'unauthorized');
  const ms = await post('', { action: 'started', id: mn.id, token: mn.token });
  check('手動起跑 → running、startedAt=按下時間', ms.runner.state === 'running' && Math.abs(ms.runner.startedAt - Date.now()) < 5000, ms.runner);
  // 名字是數字也要保持字串
  const nm = await post('', { action: 'register', name: '0912', birthday: '1994-04-04', avatar: 'turtle', course: null });
  check('名字 0912 保持字串', (await get('?r=' + nm.id + '&meta=1')).runner.name === '0912');

  console.log('3. 自由跑：開始立即計時、逾時自動結束');
  const f = await post('', { action: 'register', name: 'Amy', birthday: '1985-01-31', avatar: 'corgi', course: null });
  const fs = await post('', { action: 'start', id: f.id, token: f.token });
  check('自由跑開始 → running、startedAt=按下時間', fs.runner.state === 'running' && Math.abs(fs.runner.startedAt - Date.now()) < 5000, fs.runner);
  await sim({ u: f.id, t: f.token, file: 'scb2027_12k.gpx', from: 0, to: 3000, pace: 360, end: Date.now() + 3 * 360e3 + 20e3 }); // 位置點都在按下開始之後
  g = await get('?r=' + f.id + '&after=1');
  check('自由跑累計距離約 3 km', g.runner.runDist > 2700 && g.runner.runDist < 3400, g.runner.runDist);
  await fetch(BASE + '/mock/age?id=' + f.id + '&ms=' + 3 * 3600e3);
  g = await get('?r=' + f.id + '&after=1');
  check('3 小時沒新位置 → finished（timeout）', g.runner.state === 'finished' && g.runner.reason === 'timeout', g.runner);

  console.log('4. 取消分享');
  const c = await post('', { action: 'register', name: 'Bob', birthday: '1979-12-01', avatar: 'wolf', course: course('scb2027_21k', S, F, 21097.5, Date.now()) });
  await post('', { action: 'start', id: c.id, token: c.token });
  const cc = await post('', { action: 'cancel', id: c.id, token: c.token });
  check('取消 → cancelled', cc.runner.state === 'cancelled', cc.runner);
  check('取消後讀取不回位置', (await get('?r=' + c.id)).points.length === 0);
  check('不存在的編號 → not_found', (await get('?r=nosuchid99')).error === 'not_found');

  console.log('5. 自拍頭像');
  const big = 'data:image/jpeg;base64,' + 'A'.repeat(50000);
  check('過大的頭像被拒', (await post('', { action: 'register', name: 'C', birthday: '2000-02-02', avatar: 'selfie', avatarImg: big })).error === 'bad_avatar');
  const okImg = 'data:image/jpeg;base64,' + 'A'.repeat(8000);
  const s = await post('', { action: 'register', name: 'C', birthday: '2000-02-02', avatar: 'selfie', avatarImg: okImg });
  check('一般大小頭像 ok', s.ok && s.runner.avatarImg === okImg, s.error);

  console.log('6. 每日清理');
  await fetch(BASE + '/mock/age?id=' + c.id + '&ms=' + 4 * 86400e3);
  await fetch(BASE + '/mock/purge');
  check('取消超過 12 小時的跑者被刪除', (await get('?r=' + c.id)).error === 'not_found');
  g = await get('?r=' + id + '&after=1');
  check('進行中的跑者保留、epoch 增加', g.ok && g.epoch >= 2, g.epoch);

  console.log('7. 手機佇列塞車（12/8、12/9 實測問題）');
  // 7a. 新分享收到前一晚的舊點：不記錄、不觸發自動結束
  const q = await post('', { action: 'register', name: '上班走走', birthday: '2000-01-01', avatar: 'cat', course: null });
  await post('', { action: 'start', id: q.id, token: q.token });
  await sim({ u: q.id, t: q.token, file: 'tpe2026_42k.gpx', to: 2000, end: Date.now() - 13 * 3600e3, stale: 1 });
  g = await get('?r=' + q.id + '&after=1');
  check('13 小時前的舊點被丟掉（不寫入、lastTs 不變）', g.points.length === 0 && !g.runner.lastTs, { n: g.points.length, lastTs: g.runner.lastTs });
  check('收到舊點後仍是 running（不會被判定 2 小時沒動）', g.runner.state === 'running', g.runner);
  await sim({ u: q.id, t: q.token, file: 'tpe2026_42k.gpx', to: 500, stale: 1 });
  g = await get('?r=' + q.id + '&after=1');
  check('之後的新點正常寫入', g.points.length > 0 && g.runner.state === 'running', g.points.length);
  // 7b. 逾時結束 → 恢復分享：不會馬上又被判定逾時
  await fetch(BASE + '/mock/age?id=' + q.id + '&ms=' + 3 * 3600e3);
  check('3 小時沒動 → timeout', (await get('?r=' + q.id)).runner.reason === 'timeout');
  const rsm = await post('', { action: 'resume', id: q.id, token: q.token });
  g = await get('?r=' + q.id);
  check('恢復分享後維持 running（不會立刻又結束）', rsm.runner.state === 'running' && g.runner.state === 'running', g.runner);
  // 7b'. 逾時門檻 20 分鐘：16 分鐘沒資料不結束（過隧道＋手機延後補送），再過 5 分鐘（共 21 分鐘）才結束
  await fetch(BASE + '/mock/age?id=' + q.id + '&ms=' + 16 * 60e3);
  check('16 分鐘沒新位置 → 仍是 running', (await get('?r=' + q.id)).runner.state === 'running');
  await fetch(BASE + '/mock/age?id=' + q.id + '&ms=' + 5 * 60e3);
  g = await get('?r=' + q.id);
  check('21 分鐘沒新位置 → timeout', g.runner.state === 'finished' && g.runner.reason === 'timeout', g.runner);
  // 7c. 按結束之後才送到的點：開始～結束之間的補收，結束之後的不收
  const L = await post('', { action: 'register', name: '晚到測試', birthday: '2000-01-02', avatar: 'cat', course: null });
  const ls = await post('', { action: 'start', id: L.id, token: L.token });
  await new Promise((ok) => setTimeout(ok, 1500));
  const lf = await post('', { action: 'finish', id: L.id, token: L.token });
  const t1 = ls.runner.startedAt, t2 = lf.runner.finishedAt;
  const loc = (ts, dlat) => ({ _type: 'location', tst: ts, lat: 25.03 + dlat, lon: 121.56, acc: 5, batt: 80 });
  await post('?u=' + L.id + '&t=' + L.token, [loc(t1 + 300, 0), loc(t2 - 300, 0.0001), loc(t2 + 5000, 0.0002)]);
  g = await get('?r=' + L.id + '&after=1');
  check('結束後才送到、但在開始～結束之間的點 → 補收', g.points.length === 2, g.points.map((p) => p.ts - t1));
  check('補收不改變狀態（仍是 finished、manual）', g.runner.state === 'finished' && g.runner.reason === 'manual', g.runner);
  const xc = await post('', { action: 'register', name: '取消測試', birthday: '2000-01-03', avatar: 'cat', course: null });
  await post('', { action: 'start', id: xc.id, token: xc.token });
  await post('', { action: 'cancel', id: xc.id, token: xc.token });
  await post('?u=' + xc.id + '&t=' + xc.token, [loc(Date.now() - 500, 0)]);
  check('已取消的分享不補收', (await get('?r=' + xc.id + '&after=1')).points.length === 0);

  console.log('7d. 逾時後又收到新位置 → 自動恢復');
  const A = await post('', { action: 'register', name: '自動恢復', birthday: '2000-01-04', avatar: 'cat', course: null });
  await post('', { action: 'start', id: A.id, token: A.token });
  await post('?u=' + A.id + '&t=' + A.token, [loc(Date.now() - 1000, 0)]);
  await fetch(BASE + '/mock/age?id=' + A.id + '&ms=' + 21 * 60e3);
  check('21 分鐘沒資料 → timeout', (await get('?r=' + A.id)).runner.reason === 'timeout');
  // /mock/age 只把 updated、last_ts 往回推，started_at 沒動 → 新位置要確定晚於 finished_at（＝started_at）
  await post('?u=' + A.id + '&t=' + A.token, [loc(Date.now() + 2000, 0.001)]);
  g = await get('?r=' + A.id + '&after=1');
  check('又收到新位置 → 自動恢復 running', g.runner.state === 'running' && !g.runner.finishedAt && !g.runner.reason, g.runner);
  check('恢復後新位置有寫入', g.points.some((p) => p.lat > 25.0305), g.points.length);
  // 手動結束的不會被新位置叫回來（7c 的 L 已手動結束；它的「結束後」點在上面已被拒收）
  check('手動結束 → 新位置不會自動恢復', (await get('?r=' + L.id)).runner.state === 'finished');
  // 逾時超過 2 小時才送來的新位置 → 不恢復
  await post('?u=' + A.id + '&t=' + A.token, [loc(Date.now() + 100, 0)]);
  await fetch(BASE + '/mock/age?id=' + A.id + '&ms=' + 21 * 60e3);
  check('再次逾時', (await get('?r=' + A.id)).runner.reason === 'timeout');
  await fetch(BASE + '/mock/age?id=' + A.id + '&ms=' + 3 * 3600e3);
  await post('?u=' + A.id + '&t=' + A.token, [loc(Date.now() + 5000, 0.002)]); // 確定晚於 finished_at，只靠 2 小時限制擋下
  check('逾時已超過 2 小時 → 不自動恢復', (await get('?r=' + A.id)).runner.state === 'finished');

  console.log('7e. 公式注入');
  for (const nm of ['=N2', '+1', '-1', '@x', ' =1+1']) {
    check('名字「' + nm + '」→ bad_name_char', (await post('', { action: 'register', name: nm, birthday: '1990-01-01' })).error === 'bad_name_char');
  }
  check('名字中間有 = 可以（A=B）', (await post('', { action: 'register', name: 'A=B', birthday: '1990-01-01' })).ok);
  check('賽道 id 不是英數底線 → bad_course', (await post('', { action: 'register', name: 'X1', birthday: '1990-01-01', course: course('=N2', S, F, 42195, Date.now()) })).error === 'bad_course');

  console.log('7f. 時間上限：跑步 6 小時、等待起跑 6 小時、沒按開始 30 分鐘');
  const H6 = 6 * 3600e3;
  const M = await post('', { action: 'register', name: '上限測試', birthday: '2000-01-05', avatar: 'cat', course: null });
  await post('', { action: 'start', id: M.id, token: M.token });
  await post('?u=' + M.id + '&t=' + M.token, [loc(Date.now() - 1000, 0)]);
  check('剛開始 → running', (await get('?r=' + M.id)).runner.state === 'running');
  await fetch(BASE + '/mock/age?id=' + M.id + '&ms=' + (H6 + 60e3) + '&keys=started_at');
  await post('?u=' + M.id + '&t=' + M.token, [loc(Date.now() + 1000, 0.001)]); // 手機還一直在送
  g = await get('?r=' + M.id + '&after=1');
  check('開始超過 6 小時、手機還在送點 → 自動結束（limit）', g.runner.state === 'finished' && g.runner.reason === 'limit', g.runner);
  check('結束時間＝開始＋6 小時', g.runner.finishedAt - g.runner.startedAt === H6, g.runner.finishedAt - g.runner.startedAt);
  await post('?u=' + M.id + '&t=' + M.token, [loc(Date.now() + 3000, 0.002)]);
  check('limit 結束後再收到新位置 → 不會自動恢復', (await get('?r=' + M.id)).runner.state === 'finished');
  const M2 = await post('', { action: 'register', name: '上限讀取', birthday: '2000-01-06', avatar: 'cat', course: null });
  await post('', { action: 'start', id: M2.id, token: M2.token });
  await post('?u=' + M2.id + '&t=' + M2.token, [loc(Date.now() - 1000, 0)]);
  await fetch(BASE + '/mock/age?id=' + M2.id + '&ms=' + (H6 + 60e3) + '&keys=started_at');
  check('開始超過 6 小時、沒有新點 → 讀取時自動結束（limit）', (await get('?r=' + M2.id)).runner.reason === 'limit');
  const W = await post('', { action: 'register', name: '等太久', birthday: '2000-01-07', avatar: 'cat', course: course('tpe2026_42k', S, F, 42195, Date.now() - H6 - 60e3) });
  await post('', { action: 'start', id: W.id, token: W.token });
  g = await get('?r=' + W.id);
  check('鳴槍超過 6 小時還在等待起跑 → 自動結束（limit）', g.runner.state === 'finished' && g.runner.reason === 'limit', g.runner);
  const W2 = await post('', { action: 'register', name: '提早到', birthday: '2000-01-08', avatar: 'cat', course: course('tpe2026_42k', S, F, 42195, Date.now() + 3600e3) });
  await post('', { action: 'start', id: W2.id, token: W2.token });
  await fetch(BASE + '/mock/age?id=' + W2.id + '&ms=' + 10 * 3600e3 + '&keys=created');
  check('鳴槍前（前一晚就建立）→ 照常等待起跑', (await get('?r=' + W2.id)).runner.state === 'waiting');
  const R1 = await post('', { action: 'register', name: '誤觸', birthday: '2000-01-09', avatar: 'cat', course: null });
  const R2 = await post('', { action: 'register', name: '剛建立', birthday: '2000-01-10', avatar: 'cat', course: null });
  await post('?u=' + R1.id + '&t=' + R1.token, [loc(Date.now() - 500, 0)]); // 手機有在送點也一樣
  await fetch(BASE + '/mock/age?id=' + R1.id + '&ms=' + 31 * 60e3 + '&keys=created');
  await fetch(BASE + '/mock/purge');
  check('建立 31 分鐘沒按開始 → 清理時刪除（就算手機有送點）', (await get('?r=' + R1.id)).error === 'not_found');
  check('剛建立還沒按開始 → 清理時保留', (await get('?r=' + R2.id)).ok);
  check('等待起跑中 → 清理時保留', (await get('?r=' + W2.id)).ok);

  console.log('8. 保留 12 小時');
  await fetch(BASE + '/mock/age?id=' + L.id + '&ms=' + 6 * 3600e3);
  await fetch(BASE + '/mock/purge');
  check('結束 6 小時 → 清理時保留', (await get('?r=' + L.id)).ok);
  await fetch(BASE + '/mock/age?id=' + L.id + '&ms=' + 7 * 3600e3);
  await fetch(BASE + '/mock/purge');
  check('結束 13 小時 → 清理時刪除', (await get('?r=' + L.id)).error === 'not_found');

  console.log(fails ? '\n✗ ' + fails + ' 項失敗' : '\n全部通過');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
