import json, sys, collections, pickle
j = json.load(open(sys.argv[1], encoding="utf-8"))
nodes = {}; ways = []
for e in j["elements"]:
    if e["type"] == "node": nodes[e["id"]] = (e["lat"], e["lon"])
    elif e["type"] == "way": ways.append(e)
pickle.dump((nodes, ways), open(sys.argv[2], "wb"))
names = collections.Counter()
for w in ways:
    t = w.get("tags", {})
    for k in ("name", "ref"):
        if k in t: names[(t[k], t.get("highway"))] += 1
pats = ["環東", "經貿", "港東", "疏散", "門", "河濱", "自行車", "堤頂", "麥帥", "健康路", "塔悠", "樂群", "明水", "北安", "中山橋", "大佳", "百齡", "圓山", "迎風", "觀山", "彩虹", "美堤", "成美", "南湖", "舊宗", "民權大橋", "凱達格蘭", "田徑"]
for p in pats:
    hits = sorted({f"{n}[{h}]x{c}" for (n, h), c in names.items() if p in n})
    print(p, "->", "; ".join(hits[:25]))
