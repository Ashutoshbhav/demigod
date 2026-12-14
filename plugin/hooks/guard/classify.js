// Command guard: classify(command, ctx) says whether a Bash or PowerShell
// command is about to wipe someone's work. It only reads text. It never runs,
// changes or expands anything on the machine, and it never throws.
//
// ctx = { shell: 'bash' | 'powershell', cwd, home, tmp, root }
//   root (optional): the project folder. Without it, cwd is the project.
//   script (optional): path of the script file this text came from.
//   git (optional): pass false when the project is known to have no git.
// Returns { level: 'safe' | 'caution' | 'danger', rule, reason, target }.
import { makePlace } from './paths.js'
import { baseVars } from './expand.js'
import { runText } from './engine.js'
import { TOO_LONG, allow } from './scan.js'

const LEVELS = ['safe', 'caution', 'danger']
const MAX_PARTS = 30000
const MAX_CHARS = 250000
const MAX_WORK = 2500000
const LONG = { level: 'danger', rule: 'too-long', reason: 'This command is too long or too tangled for the guard to read, so please check it yourself.', target: '' }

export function classify(command, ctx) {
  try {
    if (typeof command !== 'string') throw new TypeError('command is not text')
    if (command.length > MAX_CHARS) return { ...LONG }
    allow(MAX_WORK)
    const g = { level: 0, rule: '', reason: '', target: '', done: false, left: MAX_PARTS }
    const pl = makePlace(ctx)
    const ps = !!ctx && /^(powershell|pwsh|ps)$/i.test(String(ctx.shell || ''))
    let text = command
    // PowerShell also accepts curly quotes and long dashes as plain ones.
    if (ps) text = text.replace(/[\u2018-\u201b]/g, "'").replace(/[\u201c-\u201e]/g, '"').replace(/[\u2013-\u2015]/g, '-')
    const base = baseVars(pl)
    runText(text, {
      g, pl, mode: ps ? 'ps' : 'sh', cwd: pl.cwd, alt: null, vars: Object.create(base), base, late: null, all: null, item: null, argv: null,
      files: Object.create(null), saved: Object.create(null), depth: 0, soft: false, strict: false, viaXargs: false,
    })
    if (g.level === 0) return { level: 'safe', rule: '', reason: 'Nothing here looks like it deletes or overwrites work.', target: '' }
    return { level: LEVELS[g.level], rule: g.rule, reason: g.reason, target: g.target }
  } catch (e) {
    if (e === TOO_LONG) return { ...LONG }
    return { level: 'danger', rule: 'guard-error', reason: 'The guard could not read this command, so please check it yourself.', target: '' }
  }
}
