"""routes.json → 加上海拔（OpenTopoData SRTM 30m）→ 輸出 GPX 與 courses.json 索引。"""
import json, sys, os, time, math, urllib.request
from xml.sax.saxutils import escape

HERE = os.path.dirname(__file__)
OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
R = 6371000.0


def hav(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    s = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * R * math.asin(min(1, math.sqrt(s)))


def cum(pts):
    d = [0.0]
    for a, b in zip(pts, pts[1:]):
        d.append(d[-1] + hav(a, b))
    return d


def sample(pts, D, step):
    out, j = [], 0
    t = 0.0
    while t <= D[-1]:
        while j < len(D) - 2 and D[j + 1] < t:
            j += 1
        f = 0 if D[j + 1] == D[j] else (t - D[j]) / (D[j + 1] - D[j])
        a, b = pts[j], pts[j + 1]
        out.append((t, a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f))
        t += step
    return out


CACHE = os.path.join(HERE, "ele_cache.json")
cache = json.load(open(CACHE)) if os.path.exists(CACHE) else {}


def elevations(latlons):
    keys = [f"{la:.5f},{lo:.5f}" for la, lo in latlons]
    need = [k for k in dict.fromkeys(keys) if k not in cache]
    for i in range(0, len(need), 100):
        chunk = need[i:i + 100]
        url = "https://api.opentopodata.org/v1/srtm30m?locations=" + "|".join(chunk)
        for attempt in range(3):
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "race-course-builder/0.1"})
                j = json.loads(urllib.request.urlopen(req, timeout=60).read())
                for k, r in zip(chunk, j["results"]):
                    cache[k] = r["elevation"]
                break
            except Exception as e:
                print("   retry", e)
                time.sleep(3)
        time.sleep(1.1)  # 公開 API 限制 1 次/秒
    json.dump(cache, open(CACHE, "w"))
    return [cache.get(k) for k in keys]


META = {
    "tpe2026_42k": {"event": "2026 臺北馬拉松", "date": "2026-12-20", "dist": "全程馬拉松 42K", "start": "臺北市市民廣場", "finish": "臺北田徑場"},
    "tpe2026_21k": {"event": "2026 臺北馬拉松", "date": "2026-12-20", "dist": "半程馬拉松 21K", "start": "臺北市市民廣場", "finish": "南京東路四段（不越過健康路口）"},
    "scb2027_42k": {"event": "2027 渣打臺北公益馬拉松", "date": "2027-01-10", "dist": "全程馬拉松 42K", "start": "凱達格蘭大道", "finish": "大直橋下"},
    "scb2027_21k": {"event": "2027 渣打臺北公益馬拉松", "date": "2027-01-10", "dist": "半程馬拉松 21K", "start": "凱達格蘭大道", "finish": "大直橋下"},
    "scb2027_12k": {"event": "2027 渣打臺北公益馬拉松", "date": "2027-01-10", "dist": "挑戰組 12K", "start": "凱達格蘭大道", "finish": "大佳河濱公園網球場"},
    "wjs2027_42k": {"event": "2027 新北市萬金石馬拉松", "date": "2027-03-21", "dist": "全程馬拉松 42K", "start": "萬里翡翠灣（太平洋建設第二停車場）", "finish": "萬里翡翠灣（太平洋建設第二停車場）"},
}
SRC = {"tpe": "https://www.taipeicitymarathon.com/place-map.php", "scb": "https://www.scbmarathon.com/race-routes.html",
       "wjs": "https://wanjinshi-marathon.com.tw/%e7%ab%b6%e8%b3%bd%e8%b7%af%e7%b7%9a/"}

# 第二個參數可指定其他路線檔（例：routes_wjs.json，北海岸另用一份路網）
routes = json.load(open(os.path.join(HERE, sys.argv[2] if len(sys.argv) > 2 else "routes.json"), encoding="utf-8"))
index = []
for key, r in routes.items():
    pts = [tuple(p) for p in r["pts"]]
    # 去除連續重複點
    pts = [p for i, p in enumerate(pts) if i == 0 or p != pts[i - 1]]
    D = cum(pts)
    sm = sample(pts, D, 50.0)
    ele = elevations([(la, lo) for _, la, lo in sm])
    # 平滑（DEM 雜訊）
    ev = [max(0.0, e) if e is not None else 0.0 for e in ele]
    w = 6
    # 隧道等路段（routes 的 "flat": [[起, 迄], ...] 公尺）：地形資料是山頂高度 → 用前後兩端高度直線內插
    for f0, f1 in r.get("flat", []):
        i0, i1 = max(0, int(f0 // 50) - 1), min(len(ev) - 1, int(f1 // 50) + 2)
        for i in range(i0 + 1, i1):
            ev[i] = ev[i0] + (ev[i1] - ev[i0]) * (i - i0) / (i1 - i0)
    ev = [sum(ev[max(0, i - w):i + w + 1]) / len(ev[max(0, i - w):i + w + 1]) for i in range(len(ev))]
    # 內插到原始節點
    def ele_at(d):
        i = min(int(d // 50), len(ev) - 2)
        f = (d - sm[i][0]) / 50.0
        return ev[i] + (ev[i + 1] - ev[i]) * max(0, min(1, f))
    gain, ref = 0.0, ev[0]
    for e in ev:  # 遲滯門檻 2 m，濾掉小起伏
        if e - ref >= 2: gain += e - ref; ref = e
        elif ref - e >= 2: ref = e
    m = META[key]
    official = r["target"]
    measured = D[-1]
    note = f"依官方路線說明與路線圖，以 OpenStreetMap 道路繪製（非官方檔案）。官方距離 {official/1000:.4g} km，本檔量測 {measured/1000:.2f} km。海拔取自 SRTM 30m 地形資料，高架與橋梁路段為地面高度。"
    name = f"{m['event']} {m['dist']}"
    gpx = ['<?xml version="1.0" encoding="UTF-8"?>',
           '<gpx version="1.1" creator="race-course-builder" xmlns="http://www.topografix.com/GPX/1/1">',
           f'  <metadata><name>{escape(name)}</name><desc>{escape(note)}</desc>'
           f'<link href="{SRC[key[:3]]}"><text>官方路線說明</text></link>'
           '<copyright author="OpenStreetMap contributors"><license>https://opendatacommons.org/licenses/odbl/</license></copyright></metadata>',
           f'  <trk><name>{escape(name)}</name><trkseg>']
    for (la, lo), d in zip(pts, D):
        gpx.append(f'    <trkpt lat="{la:.6f}" lon="{lo:.6f}"><ele>{ele_at(d):.1f}</ele></trkpt>')
    gpx += ['  </trkseg></trk>', '</gpx>']
    fn = f"{key}.gpx"
    open(os.path.join(OUT, fn), "w", encoding="utf-8").write("\n".join(gpx) + "\n")
    index.append({"id": key, "event": m["event"], "date": m["date"], "distance": m["dist"],
                  "official_m": official, "measured_m": round(measured), "gain_m": round(gain),
                  "start": m["start"], "finish": m["finish"], "file": f"course/{fn}",
                  "source": SRC[key[:3]], "note": "依官方路線說明與路線圖繪製"})
    if r.get("tunnels"): index[-1]["tunnels"] = r["tunnels"]  # 收不到 GPS 的路段（見 wanjinshi.py）
    print(f"{key}: {len(pts)} 點, 量測 {measured/1000:.2f} km / 官方 {official/1000:.4g} km, 海拔 {min(ev):.0f}–{max(ev):.0f} m, 累積爬升約 {gain:.0f} m")

json.dump({"generated": time.strftime("%Y-%m-%d"), "courses": index}, open(os.path.join(OUT, "courses.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=2)
print("寫出", OUT)
