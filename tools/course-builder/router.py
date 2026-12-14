"""OSM 路網路線串接工具：依路名偏好在 OSM 圖上做加權最短路徑。"""
import pickle, math, heapq, collections, re

SEG = re.compile(r'^[一二三四五六七八九]段$')


def match(nm, sub):
    if not nm: return False
    if nm == sub: return True
    if nm.startswith(sub) and SEG.match(nm[len(sub):]): return True
    return False

R = 6371000.0


def hav(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    s = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * R * math.asin(min(1, math.sqrt(s)))


SKIP_HW = {"proposed", "construction", "elevator", "platform", "bus_stop", "corridor", "raceway", "abandoned", "razed"}


class Graph:
    def __init__(self, pkl):
        self.nodes, ways = pickle.load(open(pkl, "rb"))
        self.ways = [w for w in ways if w.get("tags", {}).get("highway") not in SKIP_HW]
        self.adj = collections.defaultdict(list)  # node -> [(nbr, length, way_idx)]
        self.by_name = collections.defaultdict(set)  # name -> nodes
        for wi, w in enumerate(self.ways):
            nd = [n for n in w["nodes"] if n in self.nodes]
            t = w.get("tags", {})
            nm = t.get("name", "")
            for a, b in zip(nd, nd[1:]):
                d = hav(self.nodes[a], self.nodes[b])
                self.adj[a].append((b, d, wi))
                self.adj[b].append((a, d, wi))
            if nm:
                self.by_name[nm].update(nd)

    def name_nodes(self, sub):
        out = set()
        for nm, ns in self.by_name.items():
            if match(nm, sub):
                out |= ns
        return out

    def nearest(self, cand, h):
        return min(cand, key=lambda n: hav(self.nodes[n], h))

    def resolve(self, wp, prev=None):
        """wp: {'j':(A,B)} 路口 / {'n':name} 路上一點 / 只給 'h'。'h' 可為 (lat,lon) 或 'prev'。"""
        h = wp.get("h")
        if h == "prev":
            h = self.nodes[prev]
        if "node" in wp:
            return wp["node"]
        if "j" in wp:
            a, b = wp["j"]
            cand = self.name_nodes(a) & self.name_nodes(b)
            if not cand:
                raise ValueError(f"找不到路口 {a} x {b}")
            return self.nearest(cand, h) if h else next(iter(cand))
        if "n" in wp:
            cand = self.name_nodes(wp["n"])
            if not cand:
                raise ValueError(f"找不到道路 {wp['n']}")
            return self.nearest(cand, h)
        return self.nearest(self.adj.keys(), h)

    def weight(self, wi, prefer, avoid):
        t = self.ways[wi].get("tags", {})
        nm = t.get("name", "")
        hw = t.get("highway", "")
        if avoid and any(match(nm, a) for a in avoid):
            return 50.0
        if prefer and any(match(nm, p) for p in prefer):
            return 1.0
        f = 3.0
        if hw in ("steps",):
            f = 30.0
        elif hw in ("motorway", "motorway_link"):
            f = 12.0
        elif hw in ("service", "track"):
            f = 4.0
        return f

    def dijkstra(self, src, prefer=(), avoid=(), targets=None):
        dist = {src: 0.0}
        real = {src: 0.0}
        par = {}
        pq = [(0.0, src)]
        left = set(targets) if targets else None
        while pq:
            c, u = heapq.heappop(pq)
            if c > dist.get(u, 1e18):
                continue
            if left is not None:
                left.discard(u)
                if not left:
                    break
            for v, d, wi in self.adj[u]:
                nc = c + d * self.weight(wi, prefer, avoid)
                if nc < dist.get(v, 1e18):
                    dist[v] = nc
                    real[v] = real[u] + d
                    par[v] = u
                    heapq.heappush(pq, (nc, v))
        return dist, real, par

    def path(self, src, dst, prefer=(), avoid=()):
        _, real, par = self.dijkstra(src, prefer, avoid, targets=[dst])
        if dst not in real:
            raise ValueError(f"無法連通 {src}->{dst}")
        p = [dst]
        while p[-1] != src:
            p.append(par[p[-1]])
        return p[::-1], real[dst]

    def build(self, spec):
        """spec: list of waypoints; 每點可帶 'via'(偏好路名) 'avoid'。回傳 (節點序列, 每個 waypoint 的累積距離)。"""
        seq = []
        marks = []
        prev = None
        total = 0.0
        for wp in spec:
            n = self.resolve(wp, prev)
            if prev is None:
                seq = [n]
            elif wp.get("direct"):  # 地圖資料缺連接（例如橋面與下方河濱之間的坡道）→ 直線補上
                seq.append(n)
                total += hav(self.nodes[prev], self.nodes[n])
            else:
                p, d = self.path(prev, n, wp.get("via", ()), wp.get("avoid", ()))
                seq += p[1:]
                total += d
            marks.append((wp.get("label", ""), total, n))
            prev = n
        return seq, marks

    def coords(self, seq):
        return [self.nodes[n] for n in seq]


def length(pts):
    return sum(hav(a, b) for a, b in zip(pts, pts[1:]))


def dist_at_nearest(pts, h):
    """路線上最接近 h 的位置的累積距離（公尺）與偏離距離。"""
    best = (1e18, 0)
    acc = 0.0
    for i, p in enumerate(pts):
        if i:
            acc += hav(pts[i - 1], p)
        d = hav(p, h)
        if d < best[0]:
            best = (d, acc)
    return best[1], best[0]
