"""2027 萬金石馬拉松 全馬路線（北海岸，不在台北市的 graph.pkl 範圍內，另外抓一份路網）。

官方 2027 競賽規程・競賽路線：
  起點→台2線48.6km→萬里隧道→大鵬派出所→【左轉】環金路→清水路（台2線）→淡金公路（台2線）
  →折返點（台2線約27.5 km）→淡金公路（台2線）→【右轉】環金路→萬里隧道→台2線48.6km→終點
→ 單純去回同一條路：沿台 2 線（金山改走環金路、不進市區）往西，跑到全馬一半（21.0975 km）折返，原路回起點。
（48.6 − 27.5 = 21.1，與一半距離吻合；折返點落在石門洞西南方，與官方路線圖一致）

用法：python wanjinshi.py            → 寫出 routes_wjs.json
      python make_gpx.py OUT routes_wjs.json   → 加海拔、輸出 GPX 與 courses.json 片段
"""
import json, os, sys, pickle, time, urllib.request, urllib.parse
from router import Graph, hav, length, dist_at_nearest, match

HERE = os.path.dirname(os.path.abspath(__file__))
PKL = os.path.join(HERE, "graph_wjs.pkl")
BBOX = (25.14, 121.50, 25.32, 121.72)  # 萬里～石門
OFFICIAL = 42195.0

START = (25.1870, 121.6835)      # 翡翠灣（基金公路）：先從這裡畫，再依下一行修正起點
# 官方「太平洋建設第二停車場」查不到座標 → 用官方高度表對齊：隧道段（高約 28 m 的平台）從 0.4 km 開始
START_BEFORE_TUNNEL_M = 400
HUANJIN = (25.2170, 121.6380)    # 環金路中段（強制繞過金山市區）
FAR = (25.2924, 121.5341)        # 富基漁港：路線先畫過頭，再從一半距離處切斷折返
AVOID = ["中山路", "中央路", "民生路", "磺港路", "磺清路", "下社路"]  # 2026 舊路線／金山市區


def fetch():
    s, w, n, e = BBOX
    q = f'[out:json][timeout:180];(way["highway"~"^(trunk|primary|secondary|tertiary|unclassified|residential|living_street|service)(_link)?$"]({s},{w},{n},{e}););out body; >; out skel qt;'
    data = urllib.parse.urlencode({"data": q}).encode()
    urls = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]
    for i in range(6):
        try:
            raw = urllib.request.urlopen(urllib.request.Request(urls[i % 2], data=data, headers={"User-Agent": "race-course-builder/0.1"}), timeout=200).read()
            j = json.loads(raw)
            break
        except Exception as ex:
            print("retry", ex); time.sleep(15)
    else:
        sys.exit("Overpass 失敗")
    nodes = {e["id"]: (e["lat"], e["lon"]) for e in j["elements"] if e["type"] == "node"}
    ways = [e for e in j["elements"] if e["type"] == "way"]
    pickle.dump((nodes, ways), open(PKL, "wb"))


class G(Graph):
    """台 2 線（ref=2）優先，其餘道路加重，避免抄捷徑走進市區巷弄"""
    def weight(self, wi, prefer, avoid):
        t = self.ways[wi].get("tags", {})
        nm = t.get("name", "")
        if any(match(nm, a) for a in avoid): return 50.0
        if nm in prefer: return 0.9
        if "2" in t.get("ref", "").split(";"): return 1.0
        return 6.0


def main():
    if not os.path.exists(PKL):
        fetch()
    g = G(PKL)
    ref2 = {n for w in g.ways if "2" in w.get("tags", {}).get("ref", "").split(";") for n in w["nodes"] if n in g.nodes}
    s = g.nearest(ref2, START)
    hj = g.nearest(g.name_nodes("環金路"), HUANJIN)
    far = g.nearest(ref2, FAR)
    p1, _ = g.path(s, hj, prefer={"環金路"}, avoid=AVOID)
    p2, _ = g.path(hj, far, prefer={"環金路", "清水路", "淡金公路"}, avoid=AVOID)
    seq = p1 + p2[1:]
    # 隧道路段：SRTM 會量到隧道上方山頂的高度 → 記下範圍，make_gpx 在這段改用前後高度直線內插
    tun = set()
    for a, b in zip(seq, seq[1:]):
        for v, _, wi in g.adj[a]:
            if v == b and g.ways[wi].get("tags", {}).get("tunnel") == "yes":
                tun.update((a, b))
    pts = g.coords(seq)
    D = [0.0]
    for a, b in zip(pts, pts[1:]): D.append(D[-1] + hav(a, b))
    td = [D[i] for i, n in enumerate(seq) if n in tun]
    t0 = min(td)
    # 起點＝隧道南口前 START_BEFORE_TUNNEL_M；之後所有距離以新起點為 0
    s0 = t0 - START_BEFORE_TUNNEL_M
    i0 = max(i for i in range(len(D)) if D[i] <= s0)
    f = (s0 - D[i0]) / (D[i0 + 1] - D[i0])
    a, b = pts[i0], pts[i0 + 1]
    pts = [(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f)] + pts[i0 + 1:]
    tunnel = (min(td) - s0, max(td) - s0)
    # 切在一半距離
    half, acc, out = OFFICIAL / 2, 0.0, [pts[0]]
    for a, b in zip(pts, pts[1:]):
        d = hav(a, b)
        if acc + d >= half:
            f = (half - acc) / d
            out.append((a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f))
            break
        out.append(b); acc += d
    full = out + out[-2::-1]  # 折返：原路回起點
    flat = [list(tunnel), [OFFICIAL - tunnel[1], OFFICIAL - tunnel[0]]]
    print(f"  起點 {pts[0][0]:.5f},{pts[0][1]:.5f}；隧道 {tunnel[0]/1000:.2f}–{tunnel[1]/1000:.2f} km")
    for lab, h in [("萬里隧道", (25.1968, 121.6824)), ("大鵬派出所（官方 5.5k 加投中心）", (25.2126, 121.6469)), ("石門洞", (25.2959, 121.5684))]:
        d, off = dist_at_nearest(out, h)
        print(f"  {lab}: {d/1000:.2f} km（偏 {off:.0f} m）")
    print(f"  折返點 {out[-1][0]:.5f},{out[-1][1]:.5f}；全程 {length(full)/1000:.3f} km")
    # tunnels：收不到 GPS 的路段（公尺，官方距離），觀看頁用來過濾飄點、顯示「通過隧道中」
    tunnels = [{"from": round(a), "to": round(b), "name": "萬里隧道"} for a, b in flat]
    json.dump({"wjs2027_42k": {"pts": full, "target": OFFICIAL, "flat": flat, "tunnels": tunnels}}, open(os.path.join(HERE, "routes_wjs.json"), "w", encoding="utf-8"))


if __name__ == "__main__":
    main()
