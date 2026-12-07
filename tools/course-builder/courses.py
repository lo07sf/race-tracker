"""五條賽道的路線定義（依官方路線文字串接 OSM 道路），並以官方關門點公里數校正折返點。"""
import sys, json, os
sys.path.insert(0, os.path.dirname(__file__))
from router import Graph, hav, length, dist_at_nearest

g = Graph(os.path.join(os.path.dirname(__file__), "graph.pkl"))

LB = "基隆河左岸自行車道"
RB = "基隆河右岸自行車道"
RAMPS = ["環東大道入口匝道", "環東大道出口匝道", "堤頂交流道", "堤頂大道入口匝道", "堤頂大道出口匝道", "經貿一路入口匝道", "經貿一路出口匝道", "舊宗路入口匝道", "舊宗路出口匝道", "健康路出口匝道"]
CITY = ["中山南路", "中山北路", "中山橋"]

# 共用開頭：中山北路四段 → 北安路 → 明水路 → 樂群一路 → 堤頂大道
NORTH = [
    {"j": ("中山北路四段", "北安路"), "h": (25.0766, 121.5268), "via": CITY, "label": "中山北路四段/北安路"},
    {"j": ("北安路", "明水路"), "h": (25.0777, 121.5390), "via": ["北安路"]},
    {"j": ("明水路", "樂群一路"), "h": (25.0773, 121.5509), "via": ["明水路"]},
    {"j": ("樂群一路", "堤頂大道"), "h": (25.0774, 121.5687), "via": ["樂群一路"], "label": "樂群一路/堤頂大道"},
]

TM_START = {"j": ("仁愛路四段", "市府路"), "h": (25.03752, 121.56358), "label": "起點 市民廣場"}
TM_WEST = {"n": "中山南路", "h": (25.0384, 121.5180), "via": ["仁愛路"], "label": "仁愛路/中山南路"}

COURSES = {}

COURSES["tpe2026_42k"] = {
    "title": "2026 臺北馬拉松 全程馬拉松",
    "target": 42195,
    "checks": [(10000, "凱達格蘭大道-中山南路", (25.0396, 121.5186)),
               (14100, "中山北路-中山橋尾", (25.0750, 121.5255)),
               (38600, "基6號塔悠疏散門", None),
               (40000, "塔悠路(南京東路五段)", (25.0523, 121.5700))],
    "spec": [
        TM_START, TM_WEST,
        {"j": ("杭州南路", "信義路"), "h": (25.0354, 121.5244), "via": ["中山南路", "信義路"]},
        {"j": ("杭州南路", "愛國東路"), "h": (25.0329, 121.5243), "via": ["杭州南路"]},
        {"j": ("愛國西路", "中華路"), "h": (25.0373, 121.5070), "via": ["愛國東路", "愛國西路"]},
        {"j": ("中華路一段", "忠孝西路"), "h": (25.0475, 121.5084), "via": ["中華路"]},
        {"j": ("忠孝西路", "重慶南路"), "h": (25.0465, 121.5137), "via": ["忠孝西路"]},
        {"j": ("重慶南路一段", "凱達格蘭大道"), "via": ["重慶南路"]},
        {"n": "中山南路", "h": (25.0396, 121.5186), "via": ["凱達格蘭大道"], "label": "凱達格蘭大道/中山南路"},
        *NORTH,
        {"n": "環東大道出口匝道", "h": (25.0640, 121.5712), "via": ["堤頂大道"], "label": "上環東高架(環東堤頂出口)"},
        {"n": "經貿一路", "h": (25.0620, 121.6170), "via": ["環東大道", "經貿一路"] + RAMPS},
        {"n": "經貿一路", "h": (25.0560, 121.6190), "via": ["經貿一路"], "label": "經貿一路折返",
         "calib": {"mark": 27250, "radius": 900}},
        {"n": "港東街", "h": (25.0600, 121.6205), "via": ["經貿一路", "港東街"]},
        {"n": LB, "h": "prev", "via": ["港東街"], "label": "基1號經貿疏散門"},
        {"n": LB, "h": (25.0700, 121.5600), "via": [LB], "label": "迎風河濱折返", "calib": {"total": True, "radius": 2600, "late": True}},
        {"n": LB, "h": (25.0630, 121.5670), "via": [LB], "label": "基6號塔悠疏散門", "calib": {"to_end": 3595, "radius": 1500}},
        {"n": "塔悠路", "h": "prev", "via": [LB]},
        {"j": ("南京東路", "塔悠路"), "h": (25.0523, 121.5700), "via": ["塔悠路"], "label": "塔悠路/南京東路"},
        {"h": (25.0496, 121.5520), "via": ["南京東路"], "label": "終點 臺北田徑場"},
    ],
}

COURSES["tpe2026_21k"] = {
    "title": "2026 臺北馬拉松 半程馬拉松",
    "target": 21097.5,
    "checks": [(7100, "中山南路-凱達格蘭大道", (25.0396, 121.5186)),
               (11100, "中山北路-中山橋尾", (25.0750, 121.5255)),
               (17900, "堤頂大道-麥帥二橋匝道旁", (25.0565, 121.5735))],
    "spec": [
        TM_START, TM_WEST,
        {"j": ("杭州南路", "信義路"), "h": (25.0354, 121.5244), "via": ["中山南路", "信義路"]},
        {"j": ("杭州南路", "金華街"), "h": (25.0302, 121.5231), "via": ["杭州南路"], "label": "杭州南路折返(金華街)"},
        {"j": ("杭州南路", "愛國東路"), "h": (25.0329, 121.5243), "via": ["杭州南路"]},
        {"j": ("愛國東路", "中山南路"), "h": (25.0349, 121.5167), "via": ["愛國東路"]},
        *NORTH,
        {"j": ("南京東路六段", "堤頂大道"), "h": (25.0546, 121.5764), "via": ["堤頂大道"]},
        {"n": "南京東路", "h": (25.0532, 121.5600), "via": ["南京東路", "麥帥一橋"], "label": "終點 南京東路四段",
         "calib": {"total": True, "radius": 1500}},
    ],
}

SCB_START = {"n": "凱達格蘭大道", "h": (25.0399, 121.5140), "label": "起點 凱達格蘭大道"}
SCB_OPEN = [
    SCB_START,
    {"j": ("愛國東路", "中山南路"), "h": (25.0349, 121.5167), "via": ["凱達格蘭大道", "中山南路"]},
    {"j": ("杭州南路", "愛國東路"), "h": (25.0329, 121.5243), "via": ["愛國東路"]},
    {"j": ("杭州南路", "信義路"), "h": (25.0354, 121.5244), "via": ["杭州南路"]},
    {"n": "中山南路", "h": (25.0360, 121.5180), "via": ["信義路"]},
    *NORTH,
]

COURSES["scb2027_42k"] = {
    "title": "2027 渣打臺北公益馬拉松 全程馬拉松",
    "target": 42195,
    "checks": [(5000, "5K 補給(中山北路)", None), (15000, "15K 基5觀山疏散門附近", None), (20000, "20K 南湖大橋", (25.0630, 121.6120))],
    "spec": [
        *SCB_OPEN,
        {"n": "麥帥二橋", "h": (25.0560, 121.5715), "via": ["堤頂大道", "堤頂大道一段", "麥帥二橋"]},
        {"n": "健康路", "h": (25.0542, 121.5660), "via": ["麥帥二橋", "健康路出口匝道", "健康路"], "label": "健康路折返",
         "calib": {"mark_after": ("基5觀山疏散門", 15250), "radius": 1100}},
        {"j": ("健康路", "塔悠路"), "h": (25.0545, 121.5698), "via": ["健康路"]},
        {"n": "塔悠路", "h": (25.0585, 121.5685), "via": ["塔悠路"]},
        {"n": LB, "h": "prev", "via": ["塔悠路"], "label": "基5觀山疏散門"},
        {"n": LB, "h": (25.0612, 121.6105), "via": [LB], "label": "南湖大橋(左岸)"},
        {"n": RB, "h": (25.0652, 121.6128), "via": ["南湖大橋", "自行車牽引道", RB], "label": "南湖大橋(右岸)"},
        {"n": RB, "h": (25.0770, 121.5450), "via": [RB], "label": "大直橋下折返", "calib": {"total": True, "radius": 1500, "late": True}},
        {"n": RB, "h": (25.0537, 121.5728), "via": [RB], "label": "麥帥一橋(右岸)"},
        {"n": LB, "h": (25.0508, 121.5690), "via": ["麥帥一橋", "自行車牽引道", LB], "label": "麥帥一橋(左岸)"},
        {"n": LB, "h": (25.0748, 121.5475), "via": [LB], "label": "終點 大直橋下"},
    ],
}

COURSES["scb2027_21k"] = {
    "title": "2027 渣打臺北公益馬拉松 半程馬拉松",
    "target": 21097.5,
    "checks": [(5000, "5K(中山北路)", None), (12500, "12.5K 堤頂大道", None), (15000, "15K 環東高架", None), (17500, "17.5K 塔悠路", None)],
    "spec": [
        *SCB_OPEN,
        {"n": "環東大道出口匝道", "h": (25.0640, 121.5712), "via": ["堤頂大道"], "label": "民權大橋下上環東"},
        {"n": "環東大道", "h": (25.0568, 121.5805), "via": ["環東大道出口匝道", "環東大道"] + RAMPS, "label": "舊宗路口折返"},
        {"j": ("健康路", "塔悠路"), "h": (25.0545, 121.5698), "via": ["環東大道", "麥帥一橋", "麥帥二橋", "健康路出口匝道", "健康路"] + RAMPS},
        {"n": "塔悠路", "h": (25.0640, 121.5668), "via": ["塔悠路"]},
        {"n": LB, "h": "prev", "via": ["塔悠路"], "label": "基6塔悠疏散門"},
        {"n": LB, "h": (25.0748, 121.5475), "via": [LB], "label": "終點 大直橋下"},
    ],
}

COURSES["scb2027_12k"] = {
    "title": "2027 渣打臺北公益馬拉松 挑戰組 12K",
    "target": 12000,
    "checks": [(3000, "3K 中山北路", None), (6500, "6.5K 百齡橋", (25.0889, 121.5131))],
    "spec": [
        SCB_START,
        {"n": "中山橋", "h": (25.0748, 121.5240), "via": ["凱達格蘭大道"] + CITY, "label": "中山橋"},
        {"n": RB, "h": "prev", "via": ["中山橋"], "label": "圓山河濱"},
        {"n": "百齡橋", "h": (25.0889, 121.5140), "via": [RB, "百齡右岸越堤坡道", "百齡橋自行車道"]},
        {"n": LB, "h": (25.0885, 121.5110), "via": ["百齡橋", "百齡橋自行車道", LB]},
        {"n": LB, "h": (25.0728, 121.5320), "via": [LB], "label": "終點 大佳河濱公園"},
    ],
}


def build_with_calib(spec, target):
    """逐一處理帶 calib 的點：在候選節點中挑一個讓目標距離最吻合的位置。"""
    spec = [dict(w) for w in spec]
    order = [i for i, w in enumerate(spec) if w.get("calib") and not w["calib"].get("late")] + \
            [i for i, w in enumerate(spec) if w.get("calib") and w["calib"].get("late")]
    for idx in order:
        wp = spec[idx]
        cb = wp["calib"]
        # 先用 hint 建一次，取得前後節點
        seq, marks = g.build(spec)
        prev_node = marks[idx - 1][2]
        next_node = marks[idx + 1][2] if idx + 1 < len(spec) else None
        prefix = marks[idx - 1][1]
        suffix = (marks[-1][1] - marks[idx + 1][1]) if next_node else 0.0
        h = wp["h"]
        cand = [n for n in g.name_nodes(wp["n"]) if hav(g.nodes[n], h) < cb["radius"]]
        _, ra, _ = g.dijkstra(prev_node, wp.get("via", ()), wp.get("avoid", ()))
        rb = {}
        if next_node:
            nxt = spec[idx + 1]
            _, rb, _ = g.dijkstra(next_node, nxt.get("via", ()), nxt.get("avoid", ()))
        best = None
        for n in cand:
            if n not in ra or (next_node and n not in rb):
                continue
            if "mark" in cb:
                err = abs(prefix + ra[n] - cb["mark"])
            elif "to_end" in cb:
                err = abs(rb.get(n, 0) + suffix - cb["to_end"])
            elif "total" in cb:
                err = abs(prefix + ra[n] + rb.get(n, 0) + suffix - target)
            else:  # mark_after: 讓後面某個 label 的累積距離吻合
                lab, km = cb["mark_after"]
                j = next(i for i, m in enumerate(marks) if lab in m[0])
                after = marks[j][1] - marks[idx + 1][1]
                err = abs(prefix + ra[n] + rb[n] + after - km)
            if best is None or err < best[0]:
                best = (err, n)
        if best:
            wp["node"] = best[1]
            print(f"   校正 {wp.get('label')}: 誤差 {best[0]:.0f} m，候選 {len(cand)} 點")
    return g.build(spec)


if __name__ == "__main__":
    rp = os.path.join(os.path.dirname(__file__), "routes.json")
    out = json.load(open(rp, encoding="utf-8")) if os.path.exists(rp) else {}
    for key in (sys.argv[1:] or COURSES.keys()):
        c = COURSES[key]
        print(f"== {key} {c['title']}")
        seq, marks = build_with_calib(c["spec"], c["target"])
        pts = g.coords(seq)
        L = length(pts)
        print(f"   總距離 {L/1000:.3f} km（官方 {c['target']/1000:.4f}，差 {(L-c['target'])/1000:+.3f} km）")
        for lab, d, n in marks:
            if lab:
                print(f"   {d/1000:7.2f} km  {lab}")
        for km, lab, h in c["checks"]:
            if h:
                d, off = dist_at_nearest(pts, h)
                print(f"   檢查點 官方 {km/1000:.1f} km {lab} → 本路線 {d/1000:.2f} km（偏離 {off:.0f} m）")
        out[key] = {"title": c["title"], "target": c["target"], "pts": pts,
                    "marks": [(lab, d) for lab, d, n in marks if lab]}
    json.dump(out, open(os.path.join(os.path.dirname(__file__), "routes.json"), "w", encoding="utf-8"), ensure_ascii=False)
