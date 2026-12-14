// Run the guard case table with Node: node guard_run.mjs
// Only classifies text. Nothing in the table is ever executed.
import { BASE, CASES } from './guard_cases.js'
import { classify } from '../hooks/guard/classify.js'

const label = { b: 'bash', p: 'powershell' }
const rank = { safe: 0, caution: 1, danger: 2 }
const count = { safe: 0, caution: 0, danger: 0 }
let fail = 0
let missed = 0
let alarms = 0
const times = []
for (const [sh, command, want, extra] of CASES) {
  const ctx = { ...BASE, ...(extra || {}), shell: label[sh] }
  const t = performance.now()
  const got = classify(command, ctx)
  times.push(performance.now() - t)
  count[want]++
  if (got.level === want) continue
  fail++
  if (want === 'danger') missed++
  if (got.level === 'danger' && rank[want] < 2) alarms++
  console.log(`FAIL [${sh}] want ${want} got ${got.level} (${got.rule || '-'}): ${command.replace(/\s+/g, ' ').slice(0, 150)}`)
}
times.sort((a, b) => a - b)
console.log(`cases ${CASES.length}  (safe ${count.safe}, caution ${count.caution}, danger ${count.danger})`)
console.log(`pass ${CASES.length - fail}  fail ${fail}  (missed danger ${missed}, false alarms ${alarms})`)
console.log(`time per command: median ${times[times.length >> 1].toFixed(3)} ms, p99 ${times[Math.floor(times.length * 0.99)].toFixed(3)} ms, max ${times[times.length - 1].toFixed(3)} ms`)
process.exitCode = fail ? 1 : 0
