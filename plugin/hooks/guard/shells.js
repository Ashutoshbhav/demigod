// Commands that run other text: bash -c, cmd /c, powershell -Command, ssh,
// Start-Process, python -c and friends. Each one hands its text back to the walker.
import { CAUTION, DANGER, add } from './rank.js'
import { decodeUtf16 } from './scan.js'
import { normName } from './words.js'
import { child, downloads, runText, runWords } from './engine.js'
import { expandText } from './expand.js'
import { wordsValue } from './psval.js'
import { makePlace } from './paths.js'
import { scriptText } from './script.js'
import { baseName } from './pipe.js'

export const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'ash', 'fish', 'rbash'])
export const PSHELLS = new Set(['powershell', 'pwsh', 'powershell_ise'])
export const SCRIPTERS = /^(python[\d.]*w?|py|pypy3?|ipython3?|node|nodejs|perl|ruby|php|lua|deno|bun|tsx|rscript)$/

const DL = 'This downloads a script from the internet and runs it unseen'
const BLIND = 'This runs commands that the guard cannot see'
const quoteAll = (words) => (words.length === 1 ? words[0].t : words.map((w) => (w.block !== null ? `{${w.block}}` : /[\s&|;]/.test(w.t) ? `"${w.t}"` : w.t)).join(' '))

// Text that arrives on standard input, from a heredoc, a file or a pipe.
function feed(seg, prev, st) {
  if (seg.here.length) return { text: seg.here[seg.here.length - 1] }
  const s = seg.redirs.find((r) => r.op === '<<<')
  if (s) return { text: s.w.t }
  const f = seg.redirs.find((r) => r.op === '<')
  if (f) {
    const t = st.files[baseName(f.w.p)]
    if (t !== undefined) return { text: t }
    return { file: true, dl: f.w.p.startsWith('<(') && seg.subs.some((x) => downloads(x.text, st)) }
  }
  if (prev) return prev.dl ? { dl: true } : prev.text !== null ? { text: prev.text } : { blind: !prev.env }
  return null
}

function runFeed(seg, prev, st, use, strict) {
  const f = feed(seg, prev, st)
  if (!f) return
  if (f.dl) add(st, DANGER, 'download-run', DL, '')
  else if (f.text !== undefined) use(f.text)
  else if (f.blind) add(st, strict ? DANGER : CAUTION, 'pipe-to-shell', BLIND, '')
}

function runFile(w, st, use) {
  const b = baseName(w.p)
  if (st.files[b] !== undefined) use(st.files[b])
  else if (st.saved[b]) add(st, DANGER, 'download-run', 'This downloads a script from the internet and runs it unseen', w.p)
}

export function shellRule(name, args, seg, prev, st, run) {
  const starts = (t) => /^\s*(\$\(|`)/.test(t) && seg.subs.some((s) => downloads(s.text, st))
  if (SHELLS.has(name)) return posixShell(args, seg, prev, st, run, starts)
  if (PSHELLS.has(name)) return powerShell(args, seg, prev, st, run, starts)
  if (SCRIPTERS.test(name)) return interpreter(name, args, seg, prev, st, starts)
  if (name === 'cmd') {
    const k = args.findIndex((w) => /^\/{1,2}[ckr]/i.test(w.p))
    if (k < 0) return runFeed(seg, prev, st, (t) => run(t, 'cmd'), true)
    const rest = args.slice(k + 1)
    const glued = args[k].t.replace(/^\/+[ckr]/i, '')
    return run((glued ? glued + ' ' : '') + (rest.length ? quoteAll(rest) : ''), 'cmd')
  }
  if (name === 'iex' || name === 'invoke-expression') {
    const a = args.filter((w) => w.q0 || !/^-command$/i.test(w.t))
    if (seg.subs.some((s) => downloads(s.text, st)) || /downloadstring|downloadfile/i.test(a.map((w) => w.t).join(' '))) return add(st, DANGER, 'download-run', DL, '')
    if (!a.length) return runFeed(seg, prev, st, (t) => run(t, 'ps'), true)
    const v = a[0].t[0] === '(' || a[0].t[0] === '$' ? wordsValue(a, st) : null
    if (!v) return run(a.map((w) => w.t).join(' '), 'ps')
    if (!v.h) return v.l.forEach((t) => run(t, 'ps'))
    if (!/\b(init|env|hook|completion|activate)\b/i.test(a[0].t)) add(st, CAUTION, 'hidden-command', BLIND, a[0].t)
    return
  }
  if (name === 'source' || name === '.') {
    if (!args.length) return
    if (args[0].p.startsWith('<(')) {
      if (seg.subs.some((s) => s.kind === 'proc' && downloads(s.text, st))) add(st, DANGER, 'download-run', DL, '')
      return
    }
    if (args[0].p === '/dev/stdin') return runFeed(seg, prev, st, (t) => run(t, 'sh'), true)
    return runFile(args[0], st, (t) => run(t, st.mode))
  }
  if (name === 'start' || name === 'start-process' || name === 'saps') return startProgram(args, st, run)
  if (name === 'at' || name === 'batch') return runFeed(seg, prev, st, (t) => run(t, 'sh'), false)
  if (name === 'su' || name === 'script') {
    const k = args.findIndex((w) => w.p === '-c' || w.p === '--command')
    if (k >= 0 && args[k + 1]) run(args[k + 1].t, 'sh')
    return
  }
  if (name === 'ssh' || name === 'adb' || name === 'wsl') return farShell(name, args, seg, st)
  if (/^(docker|podman|docker-compose|kubectl)$/.test(name)) return container(args, seg, prev, st)
  if (name === 'osascript' || /awk$/.test(name)) {
    for (const w of args) {
      if (/empty (the )?trash/i.test(w.t)) add(st, DANGER, 'trash-empty', 'This empties the trash for good')
      if (/do shell script|system\s*\(|\|\s*"|\|&?\s*getline/.test(w.t)) for (const m of w.t.match(/"(?:[^"\\]|\\.)*"/g) || []) run(m.slice(1, -1).replace(/\\(.)/g, '$1'), 'sh')
    }
  }
}

function posixShell(args, seg, prev, st, run, starts) {
  let k = 0
  let wantC = false
  let stdin = false
  for (; k < args.length; k++) {
    const t = args[k].p
    if (t === '--') {
      k++
      break
    }
    if (!/^[-+]./.test(t)) break
    if (t[1] !== '-') {
      if (t[0] === '-' && t.includes('c')) wantC = true
      if (t[0] === '-' && t.includes('s')) stdin = true
      if (/[oO]$/.test(t)) k++
    } else if (t === '--rcfile' || t === '--init-file') k++
    else if (t === '--command') wantC = true
  }
  const w = args[k]
  if (wantC) {
    if (!w) return
    if (starts(w.t)) return add(st, DANGER, 'download-run', DL, '')
    const c = child(st, 'sh')
    if (args.length > k + 1 && !st.argv) c.argv = { l: args.slice(k + 1).flatMap((x) => expandText(x.p, st).l), h: false }
    return runText(w.t, c)
  }
  const use = (t) => run(t, 'sh')
  if (!w || stdin || w.p === '-' || w.p === '/dev/stdin') return runFeed(seg, prev, st, use, true)
  if (w.p.startsWith('<(')) {
    if (seg.subs.some((s) => s.kind === 'proc' && downloads(s.text, st))) add(st, DANGER, 'download-run', DL, '')
    return
  }
  runFile(w, st, use)
}

const PS_VALUE = ['executionpolicy', 'windowstyle', 'version', 'outputformat', 'inputformat', 'configurationname', 'workingdirectory', 'settingsfile', 'psconsolefile', 'custompipename']

function powerShell(args, seg, prev, st, run, starts) {
  const rest = (k) => {
    const w = args.slice(k)
    if (!w.length) return
    if (w.length === 1 && w[0].p === '-') return runFeed(seg, prev, st, (t) => run(t, 'ps'), true)
    if (w[0].block !== null) return
    if (starts(w[0].t)) return add(st, DANGER, 'download-run', DL, '')
    run(quoteAll(w), 'ps')
  }
  for (let k = 0; k < args.length; k++) {
    const w = args[k]
    if (!/^[-/]./.test(w.p) || w.q0) {
      if (/\.ps1$/i.test(w.p)) return runFile(w, st, (t) => run(t, 'ps'))
      return rest(k)
    }
    const f = w.p.slice(1).toLowerCase().replace(/^-/, '')
    if ('command'.startsWith(f) || f === 'commandwithargs' || f === 'cwa') return rest(k + 1)
    if ('file'.startsWith(f)) return args[k + 1] ? runFile(args[k + 1], st, (t) => run(t, 'ps')) : undefined
    if (f === 'ec' || 'encodedcommand'.startsWith(f)) {
      const t = args[k + 1] ? decodeUtf16(args[k + 1].p) : null
      if (t && /^[\x09-\x7e]*$/.test(t)) return run(t, 'ps')
      return add(st, DANGER, 'hidden-command', BLIND, '')
    }
    if (f === 'ep' || f === 'wd' || PS_VALUE.some((x) => x.startsWith(f))) k++
  }
  runFeed(seg, prev, st, (t) => run(t, 'ps'), true)
}

const CODE = {
  py: /^-[bBdEiIOPqsSuvx]*c([\s\S]*)$/, node: /^(?:-e|--eval|-p|-pe|--print)$/, perl: /^-[a-zA-Z0-9]*[eE]$/, ruby: /^-[a-zA-Z0-9]*e$/, php: /^-r$/, lua: /^-e$/,
}

function interpreter(name, args, seg, prev, st, starts) {
  const lang = /^(py|ipy)/.test(name) ? 'py' : /^(node|nodejs|deno|bun|tsx)$/.test(name) ? 'node' : name === 'rscript' ? 'lua' : name
  const use = (t) => scriptText(t, lang, child(st, 'sh'))
  const re = CODE[lang] || CODE.lua
  let k = name === 'deno' && args[0] && args[0].p === 'eval' ? 0 : -1
  if (k === 0) return args.slice(1).filter((w) => w.p[0] !== '-').forEach((w) => use(w.t))
  let found = false
  for (k = 0; k < args.length; k++) {
    const t = args[k].p
    if (t[0] !== '-' || t === '-') break
    if (lang === 'py' && t === '-m') return
    const m = re.exec(t)
    if (m) {
      const glued = m[1]
      const code = glued ? args[k].t.slice(args[k].t.length - glued.length) : args[k + 1] ? args[k + 1].t : ''
      if (starts(code)) return add(st, DANGER, 'download-run', DL, '')
      use(code)
      found = true
      if (!glued) k++
    } else if (/^--eval=/.test(t)) {
      use(args[k].t.slice(7))
      found = true
    } else if ((lang === 'py' && /^-[XW]$/.test(t)) || (lang === 'node' && /^(-r|--require|--import|--loader|-C)$/.test(t)) || (lang === 'perl' && t === '-I')) k++
  }
  if (found) return
  const w = args[k]
  if (!w || w.p === '-') return runFeed(seg, prev, st, use, false)
  if (w.p.startsWith('<(') && seg.subs.some((s) => s.kind === 'proc' && downloads(s.text, st))) return add(st, DANGER, 'download-run', DL, '')
  runFile(w, st, use)
}

function startProgram(args, st, run) {
  const prog = []
  let list = null
  for (let k = 0; k < args.length; k++) {
    const w = args[k]
    const t = w.t
    if (st.mode !== 'ps') {
      // start "title" /wait program args
      if ((w.q0 && k === 0) || /^\/[a-z]/i.test(t)) continue
      return run(quoteAll(args.slice(k)), 'cmd')
    }
    if (t[0] === '-' && !w.q0) {
      if (/^-(a|args|argumentlist|arg\w*)$/i.test(t)) {
        list = []
        while (args[k + 1] && (args[k + 1].q0 || args[k + 1].t[0] !== '-' || (args[k].t.endsWith(',') && list.length))) list.push(args[++k].t)
      } else if (!/^-(filepath|wait|passthru|nonewwindow|usenewenvironment)$/i.test(t)) k++
    } else prog.push(w.t)
  }
  if (!prog.length) return
  const a = (list || prog.slice(1)).join(' ').replace(/,\s*/g, ' ')
  const p = normName(prog[0])
  run(p + ' ' + a, PSHELLS.has(p) ? 'ps' : SHELLS.has(p) || p === 'wsl' ? 'sh' : 'cmd')
}

const SSH_V = new Set('-i -p -o -l -F -J -L -R -D -b -c -E -m -O -S -W -w -B -I -Q -s -d -u --distribution --user --cd'.split(' '))

function farShell(name, args, seg, st) {
  let k = 0
  if (name === 'adb') {
    k = args.findIndex((w) => w.p === 'shell') + 1
    if (!k) return
  } else {
    while (k < args.length && args[k].p[0] === '-') {
      if (name === 'wsl' && /^(-e|--exec|--)$/.test(args[k].p)) {
        k++
        break
      }
      k += SSH_V.has(args[k].p) ? 2 : 1
    }
    if (name === 'ssh') k++
  }
  const c = child(st, 'sh')
  if (name !== 'wsl') {
    c.pl = makePlace({ home: '/home/remote', tmp: '/tmp' })
    c.cwd = c.pl.homeShow
    c.alt = null
    c.vars = Object.create(null)
    c.vars.home = { l: [c.cwd], h: false }
  }
  const text = args.slice(k).map((w) => (name === 'wsl' && args.length - k > 1 && /\s/.test(w.p) ? `"${w.p}"` : w.p)).join(' ')
  runText(text, c)
  for (const t of seg.here) runText(t, c)
}

// docker exec, docker run, kubectl exec: look at the command inside.
function container(args, seg, prev, st) {
  const at = args.findIndex((w) => w.p === 'exec' || w.p === 'run')
  if (at < 0) return
  const rest = args.slice(at + 1)
  const k = rest.findIndex((w) => /^(rm|find|sh|bash|ash|zsh|psql|mysql|mariadb|mongosh?|redis-cli|dropdb|mysqladmin|sqlite3|env|su|sudo|git|python3?|node)$/.test(normName(w.p)) && !/^-/.test(w.p))
  if (k < 0) return
  const mounts = args[at].p === 'run' && rest.slice(0, k).some((w) => /^(-v|--volume|--mount)/.test(w.p))
  const c = child(st, 'sh')
  c.soft = !mounts
  c.cwd = null
  c.alt = null
  runWords(rest.slice(k), { ...seg, redirs: seg.redirs.filter((r) => r.op[0] === '<'), subs: [] }, prev, c)
  if (c.g !== st.g) st.g = c.g
}

