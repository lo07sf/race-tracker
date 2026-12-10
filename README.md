# 路跑即時追蹤

跑者用手機上的 [OwnTracks](https://play.google.com/store/apps/details?id=org.owntracks.android)（Android）把位置送到 Google 試算表，朋友打開一個連結就能即時看到跑者的位置、距離、配速與預估完賽時間。

- 不用額外硬體、不用登入、不用自己寫 App
- 一次性分享：分享結束 12 小時後，位置紀錄自動刪除（每天 04:00 清理）
- 支援比賽模式（選賽道：跨過起跑線自動計時、抵達終點自動完賽）與自由跑（平常練跑）

網站：<https://lo07sf.github.io/race-tracker/setup.html>

## 怎麼運作

```
跑者手機 OwnTracks ──位置──▶ Google Apps Script ──寫入──▶ Google 試算表（log / runners）
                                   ▲
設定頁（跑者）／觀看頁（朋友）──讀取──┘        網頁放在 GitHub Pages
```

1. 跑者打開**設定頁**，填名字＋生日（只用來產生固定的跑者編號，生日不儲存）、選頭像與賽道 → 「繼續」
2. 頁面產生跑者**專屬的 OwnTracks 連結**（⚡ 一鍵設定或複製貼上）→ 收到第一筆定位後按「開始」
3. 把**觀看連結**（`index.html?r=跑者編號`）或 QR 碼傳給朋友

## 檔案

| 路徑 | 說明 |
|---|---|
| `apps-script/Code.gs` | 後端（貼到 Google 試算表的 Apps Script） |
| `dashboard/` | 網站本體，GitHub Pages 發布的就是這個資料夾 |
| `dashboard/setup.html`、`setup.js` | 設定頁（跑者用） |
| `dashboard/index.html`、`app.js` | 觀看頁（朋友用）。`?demo=1` 為示範模式 |
| `dashboard/common.js` | 兩頁共用：後端呼叫、距離算法、格式 |
| `dashboard/selfie.js` | 自拍頭像：在手機上找臉、去背、裁成 128×128 |
| `dashboard/avatars.js` | 內建動物頭像 |
| `dashboard/config.js` | **網站設定：Apps Script 網址** |
| `dashboard/manifest.json`、`sw.js`、`pwa.js`、`icons/` | PWA：讓設定頁能「加到主畫面」當 App 開啟（網路優先，離線時用上次存的頁面） |
| `dashboard/course/` | 賽道 GPX 與 `courses.json`（賽事名稱、官方距離、鳴槍時間） |
| `tools/mock-gas/` | 本機模擬後端與自動測試 |
| `tools/course-builder/` | 製作賽道 GPX 的工具 |
| `.github/workflows/pages.yml` | 推送後自動發布 `dashboard/` 到 GitHub Pages |

## 部署

### 1. 後端（Google Apps Script）

1. 開一個 Google 試算表 → **擴充功能 → Apps Script**
2. 把 `apps-script/Code.gs` 全部貼上，取代原本內容，儲存
3. 上方函式選 **`setup`** → **執行**，第一次會要求授權
   （建立 `log`、`runners` 分頁、密鑰、文字欄位格式與每天 04:00 的自動清理）
4. **部署 → 新增部署作業 → 網頁應用程式**
   - 執行身分：**我**
   - 誰可以存取：**所有人**（不是「擁有 Google 帳戶的使用者」，否則 OwnTracks 送不進來）
5. 複製產生的網址（`/exec` 結尾），填到 `dashboard/config.js` 的 `EXEC_URL`

**之後修改 Code.gs**：貼上新版本 → 儲存 → 再執行一次 `setup()`（若有新增欄位）→ **部署 → 管理部署作業 → ✏️ 編輯 → 版本：新版本 → 部署**。網址不會變，網站不用改。

### 2. 網站（GitHub Pages）

1. repository 的 **Settings → Pages → Source** 選 **GitHub Actions**
2. 推送（或在網頁上傳）`dashboard/` 底下的檔案後，**Actions** 會自動發布，約 1 分鐘
3. 若沒有自動跑：**Actions → 發布網站 → Run workflow**

**在網頁上更新檔案**：點進檔案按鉛筆圖示編輯，或 **Add file → Upload files** 上傳同名檔案覆蓋，commit 後自動重新發布。
注意：網頁上傳不會套用 `.gitignore`，不要上傳含真實金鑰的檔案。

## 本機測試（不需要 Google 帳號）

需要 [Node.js](https://nodejs.org/) 18 以上。模擬後端會直接執行 `Code.gs`，並提供網站：

```powershell
node tools/mock-gas/server.js 8770
# 開 http://127.0.0.1:8770/setup.html

# 另開一個視窗跑後端自動測試
node tools/mock-gas/test-backend.js 8770
```

只想看網站、連到真正的 Apps Script：執行 `preview.bat`（需要 Python），開 <http://localhost:8765/setup.html>。

## 新增賽道

1. 準備賽道 GPX（`trkpt` 或 `rtept`），放到 `dashboard/course/`
2. 在 `dashboard/course/courses.json` 加一筆：

```json
{
  "id": "xxx2027_42k",
  "event": "2027 ○○馬拉松",
  "date": "2027-03-01",
  "gun": "2027-03-01T06:00:00+08:00",
  "distance": "全程馬拉松 42K",
  "official_m": 42195,
  "measured_m": 42180,
  "gain_m": 80,
  "start": "起點名稱",
  "finish": "終點名稱",
  "file": "course/xxx2027_42k.gpx",
  "source": "官方路線圖網址",
  "note": "依官方路線說明繪製"
}
```

- `gun`：官方鳴槍時間。鳴槍前 30 分鐘才開始偵測跨線；時間未公告時填已知最早時間，並加 `"gun_note": "待官方公告"`
- `official_m`：官方距離。GPX 量出的長度會等比例縮放成這個距離
- 已過比賽日的賽事不會出現在選單中

## 狀態與判定規則

| 狀態 | 說明 |
|---|---|
| ready | 已按「繼續」，還沒按「開始」 |
| waiting | 比賽模式：等待跨過起跑線 |
| running | 計時中 |
| finished | 已結束（抵達終點／按完賽／超過 15 分鐘沒有新位置） |
| cancelled | 起跑前取消分享 |

- **起跑**：進入 GPX 起點 120 m 內、再離開 300 m 以上 → 起跑時間＝最後一次在起點附近的時間
  - 保險：鳴槍後曾到過起點 1 km 內、之後又比最接近時遠離 500 m → 起跑時間＝最接近起點的時刻（起點座標有誤差時）
  - 再保險：跑者可在設定頁按「已經跨過起跑線，卻沒有開始計時？」手動開始
- **完賽**：已跑超過官方距離 85% 且進入終點 100 m 內
- **距離**：設定頁與觀看頁用同一套算法（`common.js`）：有賽道時把位置貼合到賽道上，自由跑用 GPS 累加
- **飄點**：精度差於 50 m、或兩點間速度超過 9 m/s 的位置不計
- **清理**：每天 04:00 刪除結束超過 12 小時的跑者與其位置紀錄

## 隱私

- 生日不儲存：名字＋生日以伺服器密鑰做 HMAC，產生無法反推的 10 碼跑者編號
- 每位跑者有一把隨機金鑰（OwnTracks 連結裡的 `t=`），沒有金鑰無法送位置或改狀態
- 金鑰綁手機：只存在建立分享的那支手機上；光知道名字＋生日拿不到金鑰。分享進行中，別支手機用同樣名字＋生日註冊會被擋下；沒在進行時則發一把新金鑰、舊的立即失效
- 按「開始」之前不公開位置：API 只回傳「最後收到定位的時間」，不回傳經緯度；位置只透過開始後的軌跡點公開
- 觀看連結只含跑者編號，拿到連結的人才看得到
- 自拍照只在手機上處理，只上傳 128×128 的小頭像

## 素材來源

- App 圖示：[OpenMoji](https://openmoji.org/library/emoji-1F47E/) 👾（1F47E），授權 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)。另加淺紫底色做成 Android／iPhone 主畫面圖示
