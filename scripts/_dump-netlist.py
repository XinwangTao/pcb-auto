import json, sys
p = sys.argv[1]
j = json.load(open(p, encoding="utf-8"))
rows = None
if isinstance(j, list):
    rows = j
elif isinstance(j, dict):
    for k in ("parts", "netlist", "components", "rows"):
        if isinstance(j.get(k), list):
            rows = j[k]
            break
if rows is None:
    print("top keys:", list(j.keys())[:20] if isinstance(j, dict) else type(j))
    print(json.dumps(j, ensure_ascii=False)[:600])
    sys.exit(0)
print("rows:", len(rows), "first:", json.dumps(rows[0], ensure_ascii=False)[:300])
net = {}
for r in rows:
    if not isinstance(r, dict):
        continue
    pins = r.get("pins") or {}
    for pin, n in pins.items():
        net.setdefault(n or "(空)", []).append("%s.%s" % (r.get("des"), pin))
print("nets:", len(net))
for n in sorted(net):
    print("%-14s %2d  %s" % (n, len(net[n]), ", ".join(net[n])))
