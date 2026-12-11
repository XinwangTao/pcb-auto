"""修注入②：它改的设计没有产物，所以造不出孤儿。

## 问题

注入② 想让「一个真实设计的产物变成孤儿」，做法是改 `esp32-usbc.json` 的 name。
但 `make_tmp` 只复制了 `13pc12u` / `15pl29e` / 一个孤儿的产物 ——
`esp32-usbc.json` 对应的产物（`13pc12u`）**在临时仓库里叫 `13pc12u`**，
改 `esp32-usbc.json` 的 name 根本不影响任何产物的归属。

## 修法

改成：把**临时仓库里某个有产物的设计**的 name 改掉，
使该产物的 name 在 designs/ 里找不到 → 变成未登记孤儿。

做法：读出临时仓库里产物的 name，找一个 designs/*.json 里 name 相同的，
把那个 json 的 name 改掉。
"""
import io

P = 'out/_probe/prove-orphan.py'
s = io.open(P, encoding='utf-8').read()

OLD = """def inj_new_orphan(tmp, orphan_name):
    \"\"\"改掉一个真实设计文件的名字 → 它的产物变成孤儿（未登记）。\"\"\"
    p = os.path.join(tmp, 'designs', 'esp32-usbc.json')
    j = json.loads(io.open(p, encoding='utf-8').read())
    j['name'] = 'Renamed_Design_That_No_Artifact_Uses_9999'
    io.open(p, 'w', encoding='utf-8').write(json.dumps(j, ensure_ascii=False, indent=2))"""

NEW = """def inj_new_orphan(tmp, orphan_name):
    \"\"\"把**有产物的那个设计**改名 → 它的产物变成未登记孤儿。

    上一版改的是 esp32-usbc.json，但临时仓库里没有 esp32-usbc 的产物
    （产物按设计名 13pc12u 存的），所以改名字根本不产生孤儿。
    改成从「临时仓库里实际存在的产物名」反查 designs/，再改那个。
    \"\"\"
    # 收集临时仓库里产物的设计名
    art_names = set()
    for d in os.listdir(os.path.join(tmp, 'out')):
        sp = os.path.join(tmp, 'out', d, '_design.snapshot.json')
        if not os.path.exists(sp):
            continue
        try:
            nm = json.loads(io.open(sp, encoding='utf-8').read()).get('name')
        except Exception:
            continue
        if nm:
            art_names.add(nm)

    # 找一个 designs/*.json，其 name 在这批产物名里（且不是那个孤儿）
    for f in os.listdir(os.path.join(tmp, 'designs')):
        if not f.endswith('.json'):
            continue
        p = os.path.join(tmp, 'designs', f)
        j = json.loads(io.open(p, encoding='utf-8').read())
        if j.get('name') in art_names and j.get('name') != orphan_name:
            j['name'] = 'Renamed_Design_That_No_Artifact_Uses_9999'
            io.open(p, 'w', encoding='utf-8').write(json.dumps(j, ensure_ascii=False, indent=2))
            return
    raise AssertionError('找不到「有产物的设计」可改名 —— 注入②无从做起')"""

assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)
io.open(P, 'w', encoding='utf-8').write(s)
print('  已修注入②：从实际产物名反查设计文件')
