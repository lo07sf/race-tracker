import urllib.request, urllib.parse, json, sys, time
q = """[out:json][timeout:300];
(way["highway"](25.005,121.49,25.10,121.635););
out body; >; out skel qt;"""
data = urllib.parse.urlencode({"data": q}).encode()
for url in ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]:
    try:
        req = urllib.request.Request(url, data=data, headers={"User-Agent": "race-course-builder/0.1"})
        t = time.time()
        raw = urllib.request.urlopen(req, timeout=320).read()
        open(sys.argv[1], "wb").write(raw)
        j = json.loads(raw)
        ways = sum(1 for e in j["elements"] if e["type"] == "way")
        nodes = sum(1 for e in j["elements"] if e["type"] == "node")
        print(url, "ok", len(raw)//1024, "KB", "ways", ways, "nodes", nodes, round(time.time()-t), "s")
        break
    except Exception as e:
        print(url, "fail", e)
