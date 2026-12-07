/* 自拍頭像：照片只在手機上處理 → 找臉、去背 → 圓形裁切（可拖曳、縮放）→ 輸出 128×128 JPEG dataURL
 * 用法：const dataUrl = await Selfie.pick(容器元素)   // 取消時回傳 null
 * 找臉／去背用 MediaPipe（第一次選自拍時才下載，約 3 MB）；載入失敗時改為手動裁切。
 */
(function () {
  'use strict';
  const MP = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
  const FACE_MODEL = 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';
  const SEG_MODEL = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite';
  const WORK = 640;        // 處理用的最大邊長
  const OUT = 128;         // 上傳頭像尺寸
  const MAX_LEN = 40000;   // dataURL 長度上限（後端 45000）
  const BG = '#e3ebf5';    // 去背後的底色

  let vision = null; // { fd, seg } 只載入一次
  async function loadVision() {
    if (vision) return vision;
    const V = await import(MP + '/vision_bundle.mjs');
    const fs = await V.FilesetResolver.forVisionTasks(MP + '/wasm');
    const [fd, seg] = await Promise.all([
      V.FaceDetector.createFromOptions(fs, { baseOptions: { modelAssetPath: FACE_MODEL, delegate: 'CPU' }, runningMode: 'IMAGE' }),
      V.ImageSegmenter.createFromOptions(fs, { baseOptions: { modelAssetPath: SEG_MODEL, delegate: 'CPU' }, runningMode: 'IMAGE', outputConfidenceMasks: true, outputCategoryMask: false })
    ]);
    vision = { fd, seg };
    return vision;
  }
  const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

  function readImage(file) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); res(img); };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('無法讀取照片')); };
      img.src = url;
    });
  }
  function toCanvas(img) {
    const k = Math.min(1, WORK / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c;
  }

  // 找臉＋去背；回傳 { canvas（透明背景）, face: {x,y,w,h} | null }
  async function process(src) {
    const v = await withTimeout(loadVision(), 20000);
    const det = v.fd.detect(src);
    const bb = det.detections && det.detections[0] && det.detections[0].boundingBox;
    const face = bb ? { x: bb.originX, y: bb.originY, w: bb.width, h: bb.height } : null;
    const res = v.seg.segment(src);
    const masks = res.confidenceMasks || [];
    const m = masks[masks.length - 1];
    if (!m) return { canvas: src, face, cut: false };
    const conf = m.getAsFloat32Array(), mw = m.width, mh = m.height;
    // 確認遮罩是「人」：臉中心的信心值應該高，否則反轉
    let invert = false;
    if (face) {
      const fx = Math.min(mw - 1, Math.round((face.x + face.w / 2) * mw / src.width)), fy = Math.min(mh - 1, Math.round((face.y + face.h / 2) * mh / src.height));
      invert = conf[fy * mw + fx] < 0.5;
    }
    const out = document.createElement('canvas');
    out.width = src.width; out.height = src.height;
    const ctx = out.getContext('2d');
    ctx.drawImage(src, 0, 0);
    const id = ctx.getImageData(0, 0, out.width, out.height), px = id.data;
    let solid = 0;
    for (let y = 0; y < out.height; y++) {
      const my = Math.min(mh - 1, Math.floor(y * mh / out.height));
      for (let x = 0; x < out.width; x++) {
        let c = conf[my * mw + Math.min(mw - 1, Math.floor(x * mw / out.width))];
        if (invert) c = 1 - c;
        const a = Math.max(0, Math.min(255, Math.round((c - 0.3) / 0.4 * 255)));
        px[(y * out.width + x) * 4 + 3] = a;
        if (a > 128) solid++;
      }
    }
    masks.forEach((x) => x.close && x.close());
    // 幾乎沒偵測到人（例如拍到風景、插畫）→ 不去背，用原圖
    if (solid < out.width * out.height * 0.04) return { canvas: src, face, cut: false };
    ctx.putImageData(id, 0, 0);
    return { canvas: out, face, cut: true };
  }

  function pick(host) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (v) => { if (done) return; done = true; host.innerHTML = ''; resolve(v); };
      const input = document.createElement('input');
      input.type = 'file'; input.accept = 'image/*'; input.setAttribute('capture', 'user');
      input.addEventListener('cancel', () => { if (!host.firstChild) finish(null); });
      input.addEventListener('change', async () => {
        const file = input.files && input.files[0];
        input.value = '';
        if (!file) { if (!host.firstChild) finish(null); return; }
        let img;
        try { img = await readImage(file); } catch (e) { alert(e.message); if (!host.firstChild) finish(null); return; }
        openEditor(toCanvas(img));
      });
      input.click();

      function openEditor(src) {
        host.innerHTML = `<div class="sheet-bg"><div class="sheet" role="dialog" aria-modal="true">
          <h3>調整你的頭像</h3>
          <div class="crop"><div class="crop-ring"><canvas id="sfCv" width="400" height="400" aria-label="頭像預覽，可拖曳"></canvas></div></div>
          <div class="zoom-row"><span>縮放</span><input type="range" id="sfZoom" min="0" max="100" value="50" aria-label="縮放"></div>
          <p style="text-align:center" id="sfMsg">正在找你的臉並去背…</p>
          <div class="row btns"><button class="btn" type="button" id="sfRetake">重拍</button><button class="btn primary" type="button" id="sfUse" disabled>使用這張</button></div>
          <p class="opt-note" style="text-align:center">🔒 照片只在你的手機上處理，只會上傳 128×128 的小頭像，<br>分享結束 3 天後連同位置紀錄一起刪除。</p>
        </div></div>`;
        const bg = host.firstChild, cv = host.querySelector('#sfCv'), ctx = cv.getContext('2d');
        const zoomEl = host.querySelector('#sfZoom'), msg = host.querySelector('#sfMsg'), useBtn = host.querySelector('#sfUse');
        bg.addEventListener('click', (e) => { if (e.target === bg) finish(null); });
        host.querySelector('#sfRetake').onclick = () => input.click();

        let img = src, cx = src.width / 2, cy = src.height / 2, minS = 1, maxS = 1, s = 1; // s = 每個畫布像素對應的來源像素
        const D = cv.width;
        function setup(face) {
          const cover = Math.min(img.width, img.height) / D;      // 剛好填滿圓
          maxS = cover; minS = cover / 6;
          if (face) {
            cx = face.x + face.w / 2; cy = face.y + face.h * 0.55;
            s = Math.min(maxS, Math.max(minS, (face.w / 0.5) / D)); // 臉約佔圓寬一半
          } else { cx = img.width / 2; cy = img.height / 2; s = cover; }
          zoomEl.value = Math.round(100 * (Math.log(maxS / s) / Math.log(maxS / minS)));
          draw();
        }
        function draw(target, size) {
          const c = target || ctx, n = size || D;
          c.save();
          c.clearRect(0, 0, n, n);
          c.beginPath(); c.arc(n / 2, n / 2, n / 2, 0, Math.PI * 2); c.clip();
          c.fillStyle = BG; c.fillRect(0, 0, n, n);
          const k = (D / n) * s; // 來源像素 / 目標像素
          c.drawImage(img, cx - (n / 2) * k, cy - (n / 2) * k, n * k, n * k, 0, 0, n, n);
          c.restore();
        }
        zoomEl.addEventListener('input', () => { s = maxS * Math.pow(minS / maxS, zoomEl.value / 100); draw(); });

        // 拖曳＋雙指縮放
        const ptrs = new Map();
        let last = null;
        const scaleCss = () => cv.width / cv.getBoundingClientRect().width;
        cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); last = null; });
        cv.addEventListener('pointermove', (e) => {
          if (!ptrs.has(e.pointerId)) return;
          const prev = ptrs.get(e.pointerId);
          ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (ptrs.size === 1) {
            const k = scaleCss() * s;
            cx -= (e.clientX - prev.x) * k; cy -= (e.clientY - prev.y) * k;
          } else if (ptrs.size === 2) {
            const [a, b] = [...ptrs.values()], dist = Math.hypot(a.x - b.x, a.y - b.y);
            if (last) { s = Math.min(maxS, Math.max(minS, s * last / dist)); zoomEl.value = Math.round(100 * (Math.log(maxS / s) / Math.log(maxS / minS))); }
            last = dist;
          }
          cx = Math.max(0, Math.min(img.width, cx)); cy = Math.max(0, Math.min(img.height, cy));
          draw();
        });
        const up = (e) => { ptrs.delete(e.pointerId); last = null; };
        cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);

        useBtn.onclick = () => {
          const out = document.createElement('canvas'); out.width = out.height = OUT;
          const oc = out.getContext('2d');
          oc.fillStyle = BG; oc.fillRect(0, 0, OUT, OUT); // JPEG 沒有透明：圓外也填底色
          draw(oc, OUT);
          let q = 0.86, url = out.toDataURL('image/jpeg', q);
          while (url.length > MAX_LEN && q > 0.3) { q -= 0.12; url = out.toDataURL('image/jpeg', q); }
          finish(url);
        };

        setup(null);
        process(src).then((r) => {
          if (done || !host.contains(cv)) return;
          img = r.canvas; setup(r.face);
          msg.textContent = r.face && r.cut ? '已自動找到你的臉並去背。可以拖曳、雙指縮放調整位置。' : r.cut ? '沒有找到臉，已去背。請拖曳、縮放調整位置。' : '沒有偵測到人像，保留原圖。請拖曳、縮放調整位置。';
          useBtn.disabled = false;
        }).catch(() => {
          if (done || !host.contains(cv)) return;
          msg.textContent = '無法自動去背（網路或手機不支援），請拖曳、縮放調整位置。';
          useBtn.disabled = false;
        });
      }
    });
  }

  window.Selfie = { pick };
})();
