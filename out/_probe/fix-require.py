"""修 probe-stepdriver-keepout.mjs：ESM 里不能用 require。"""
import io

P = 'out/_probe/probe-stepdriver-keepout.mjs'
s = io.open(P, encoding='utf-8').read()

s = s.replace("import { readFileSync, existsSync } from 'node:fs';",
              "import { readdirSync, readFileSync } from 'node:fs';")
s = s.replace("for (const f of require('node:fs').readdirSync('designs').filter((x) => x.endsWith('.json'))) {",
              "for (const f of readdirSync('designs').filter((x) => x.endsWith('.json'))) {")

io.open(P, 'w', encoding='utf-8').write(s)
print('  已修 require')
