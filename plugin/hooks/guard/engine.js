// Walks a command line, one simple command at a time, and applies the rules.
import { lex } from './lex.js'
import { spend } from './scan.js'
import { head, isAssign, normName } from './words.js'
import { expandBraces, expandText } from './expand.js'
import { DANGER, add, emptied, overwrite, replaceProfile, targetsOfText } from './rank.js'
import { DELETERS, deletePiped, deleteRule, findRule, listRoots, wordTargets } from './delete.js'
import { diskRule, fileRule, rareRule } from './misc.js'
import { SQL_TOOLS, sqlRule } from './sql.js'
import { gitRule } from './git.js'
import { wordsValue } from './psval.js'
import { PSHELLS, SCRIPTERS, SHELLS, shellRule } from './shells.js'
import { DOWNLOADERS, produce } from './pipe.js'

const MAX_DEPTH = 12

const both = (a, b) => ({ l: [...new Set([...a.l, ...b.l])].slice(0, 40), h: a.h || b.h })

function setVar(st, name, v) {
  st.vars[name] = v
  if (st.seen) st.seen[name] = st.seen[name] ? both(st.seen[name], v) : v
}

// Every value the text gives to a variable, wherever it does so. A cleanup
// function is often written above the line that sets the folder it deletes.
function allValues(segs, st) {
  const c = child(st)
  c.seen = Object.create(null)
  for (const g of segs) {
    if (st.mode === 'ps') assignPs(g.w, c)
    else {
      const w = g.w[0] && /^(export|local|readonly|declare|typeset)$/.test(g.w[0].p) ? g.w.slice(1).filter((x) => isAssign(x.p)) : g.w
      if (w.length && w.every((x) => isAssign(x.p))) assignSh(w, c)
    }
  }
  return c.seen
}

const braces = (w) => w.reduce((n, x) => n + (x.q ? 0 : x.p === '{' ? 1 : x.p === '}' ? -1 : 0), 0)

// Does this part open a function body? Returns the function's name.
function functionName(segs, k) {
  const w = segs[k].w
  if (w[0] && w[0].p === 'function' && w[1]) return w[1].p
  if (k > 1 && w[0] && w[0].p === '{' && segs[k - 1].sep === ')' && !segs[k - 1].w.length && segs[k - 2].sep === '(' && segs[k - 2].w.length) {
    return segs[k - 2].w[segs[k - 2].w.length - 1].p
  }
  return ''
}

// What the calls of a function pass to it, for $1 and friends.
function passed(segs, name, st) {
  const l = []
  let h = false
  spend(segs.length * 4)
  for (const g of segs) {
    if (!g.w[0] || g.w[0].p !== name || g.sep === '(') continue
    for (const x of g.w.slice(1)) {
      const v = expandText(x.p, st)
      l.push(...v.l)
      h = h || v.h
    }
  }
  return l.length ? { l: l.slice(0, 40), h } : null
}

// A copy of the state for nested text. Changes inside it do not leak out.
export function child(st, mode) {
  return { ...st, mode: mode || st.mode, vars: Object.create(st.vars), files: Object.create(st.files), depth: st.depth + 1, viaXargs: false }
}

export function runText(text, st) {
  if (st.g.done || !text) return
  if (st.depth > MAX_DEPTH) return add(st, DANGER, 'too-deep', 'This command is nested too deeply for the guard to read', '')
  const stack = []
  let prev = null
  let start = true
  spend(text.length * 4)
  const segs = lex(text, st.mode)
  const sh = st.mode === 'sh'
  if (/\btrap\s|\(\)\s*\{|\bfunction\s/i.test(text)) st.all = allValues(segs, st)
  const saved = { late: st.late, argv: st.argv }
  let open = 0
  for (let k = 0; k < segs.length; k++) {
    if (st.g.done) return
    const fn = sh && !open && st.all ? functionName(segs, k) : ''
    if (fn) {
      st.late = st.all
      st.argv = passed(segs, fn, st) || st.argv
      open = 1
      if (braces(segs[k].w) === 0) open = 0
    } else if (open) open += braces(segs[k].w)
    if (--st.g.left < 0) return add(st, DANGER, 'too-long', 'This command has too many parts for the guard to read', '')
    const seg = segs[k]
    if (start) prev = null
    // "(a; b) > file": the redirect belongs to the group, which does print.
    seg.group = k > 0 && segs[k - 1].sep === ')'
    const out = runSeg(seg, prev, st, segs[k + 1])
    start = seg.sep !== '|'
    prev = start ? null : out
    if (seg.sep === '(') stack.push({ cwd: st.cwd, alt: st.alt, vars: st.vars })
    else if (seg.sep === ')' && stack.length) Object.assign(st, stack.pop())
    if (seg.sep === '(') st.vars = Object.create(st.vars)
    if (open <= 0 && !fn && st.late !== saved.late) Object.assign(st, saved)
  }
}

const STATEMENT = new Set(['if', 'elseif', 'else', 'foreach', 'for', 'while', 'do', 'try', 'catch', 'finally', 'switch', 'function', 'filter', 'trap', 'begin', 'process', 'end'])

function runSeg(seg, prev, st, next) {
  for (const s of seg.subs) {
    const c = child(st)
    if (s.kind === 'group') c.item = st.item
    runText(s.text, c)
    if (st.g.done) return null
  }
  if (st.mode === 'ps') {
    // "if (x) { a } b": the words after a statement block are a new command.
    const first = seg.w[0] && !seg.w[0].q ? seg.w[0].t.toLowerCase() : ''
    if (STATEMENT.has(first) && !(first === 'foreach' && prev)) return runStatement(seg, st, first)
  }
  return runWords(seg.w, seg, prev, st, next)
}

function runBlock(text, st, item) {
  const c = child(st)
  c.vars = st.vars
  if (item) c.item = item
  runText(text, c)
  st.cwd = c.cwd
}

function runStatement(seg, st, first) {
  let from = 0
  const w = seg.w
  if (first === 'foreach' && w[1] && w[1].t[0] === '(') {
    const m = /^\(\s*\$([\w:]+)\s+in\s+([\s\S]*)\)$/i.exec(w[1].t)
    if (m) st.vars[m[1].toLowerCase()] = wordsValue((lex(m[2], 'ps')[0] || { w: [] }).w, st)
  }
  const late = st.late
  if (first === 'function') st.late = st.all
  for (let i = 0; i < w.length; i++) {
    if (w[i].block === null) continue
    runBlock(w[i].block, st)
    from = i + 1
  }
  st.late = late
  const rest = w.slice(from)
  if (from && rest.length) return runSeg({ ...seg, w: rest, subs: [] }, null, st)
  return null
}

const PS_SET = /^(?:\[[\w.[\], ]+\])*\$([A-Za-z_][\w:]*)(\+?=)?([\s\S]*)$/

// Remember simple assignments so later paths can be read.
function assignPs(words, st) {
  const m = words.length ? PS_SET.exec(words[0].t) : null
  if (!m || words[0].q0) return null
  let rest
  if (m[2]) rest = m[3] ? [{ ...words[0], t: m[3], p: m[3], q0: words[0].q }, ...words.slice(1)] : words.slice(1)
  else if (m[3] === '' && words[1] && /^\+?=/.test(words[1].t) && !words[1].q0) {
    rest = words[1].t === '=' || words[1].t === '+=' ? words.slice(2) : [{ ...words[1], t: words[1].t.replace(/^\+?=/, ''), p: words[1].p.replace(/^\+?=/, '') }, ...words.slice(2)]
  } else return null
  const name = m[1].toLowerCase().replace(/^(env|global|script|local|private):/, '')
  setVar(st, name, rest.length && rest[0].block === null ? wordsValue(rest, st) : { l: [''], h: true })
  return rest
}

function assignSh(words, st) {
  for (const w of words) {
    const at = w.p.indexOf('=')
    const name = w.p.slice(0, at).replace(/\+$/, '').toLowerCase()
    const raw = /^\w+=[A-Za-z]:\\/.test(w.t) ? w.t.slice(w.t.indexOf('=') + 1) : w.p.slice(at + 1)
    setVar(st, name, expandText(raw, st))
  }
}

export function runWords(words, seg, prev, st, next) {
  const ps = st.mode === 'ps'
  if (ps) {
    // param([string]$Out = 'out'): the defaults.
    const pa = words[0] && /^param\(([\s\S]*)\)$/i.exec(words[0].t)
    if (pa) for (const m of pa[1].matchAll(/\$(\w+)\s*=\s*("[^"]*"|'[^']*'|[\w./\\:-]+)/g)) setVar(st, m[1].toLowerCase(), expandText(m[2].replace(/^["']|["']$/g, ''), st))
    const rest = assignPs(words, st)
    if (rest) {
      if (!rest.length || rest[0].q0 || rest[0].t[0] === '$') return null
      words = rest
    }
  } else if (words.length && words.every((w) => isAssign(w.p))) {
    assignSh(words, st)
    words = []
  }
  let h = head(words, st.mode)
  for (const r of seg.redirs) {
    if (r.op === '>' || r.op === '>|' || r.op === '>>' || r.op === '>&') {
      if (/^(\/dev\/(null|stdout|stderr|tty)|nul|\$null)$/i.test(r.w.p)) continue
      const none = r.op !== '>>' && !seg.group && writesNothing(h, words, st)
      for (const t of wordTargets(r.w, st)) {
        overwrite(t, r.op === '>>', st)
        if (none) emptied(t, st)
        if (r.op !== '>>') replaceProfile(t, st)
      }
    } else if (r.op === '<') fileRule('cat', [r.w], st)
  }
  if (h.word && !(ps && h.word.q0 && words[0] === h.word)) h = resolveHead(h, st, seg, prev)
  if (h && h.name && !st.g.done) dispatch(h.name, h.args, seg, prev, st, next)
  if (ps && !st.g.done) {
    const each = h && /^(%|foreach-object|foreach)$/.test(h.name) ? (prev && prev.roots) || { l: [''], h: true } : null
    for (const w of words) if (w.block !== null) runBlock(w.block, st, each || st.item)
    dotNet(words, st)
  }
  return produce(h || { name: '', args: [] }, words, seg, prev, st)
}

// Commands that print nothing: "> file", ": > file", "echo -n > file".
function writesNothing(h, words, st) {
  if (!words.length || (!h.name && /^(do|then|else|!|\{)$/.test(words[words.length - 1].p))) return true
  if (h.name === ':' || h.name === 'true' || h.name === '$null') return true
  if (h.name === 'cat' || h.name === 'type') return h.args.length === 1 && /^(\/dev\/null|nul)$/i.test(h.args[0].p)
  if (h.name === 'echo' || h.name === 'printf') return h.args.every((w) => /^-[neE]+$/.test(w.p) || w.p.trim() === '')
  return st.mode === 'ps' && words.length === 1 && words[0].q0 && words[0].t.trim() === ''
}

// A command word made of a variable or $(...): $r -rf x, $(which rm) -rf x.
function resolveHead(h, st, seg, prev) {
  const t = h.word.t
  if (!/[$`%{]/.test(t) || (st.mode === 'ps' && t[0] !== '$')) return h
  if (h.word.brace) {
    const list = expandBraces(h.word.p)
    if (list.length > 1 && st.depth < 4) {
      runText(list.join(' ') + ' ' + h.args.map((w) => w.p).join(' '), child(st))
      return null
    }
  }
  const v = expandText(t, st)
  if (!v.h) {
    const x = v.l[0]
    if (/\s/.test(x.trim()) && !/[\\/]/.test(x.split(/\s/)[0])) {
      runText(x + ' ' + h.args.map((w) => (/[\s"']/.test(w.t) ? '"' + w.t + '"' : w.t)).join(' '), child(st))
      return null
    }
    return { ...h, name: normName(x) }
  }
  const flags = h.args.length ? h.args[0].p : ''
  const rec = st.mode === 'ps' ? /^-r(ec\w*)?$/i.test(flags) || /^-[rf]{2}$/i.test(flags) : /^(-[rRfvid]*[rR][rRfvid]*|--recursive)$/.test(flags)
  if (rec && h.args.length > 1) add(st, DANGER, 'unknown-command', 'This runs a command the guard cannot work out, with options that delete folders', t)
  return h
}

// [IO.Directory]::Delete('x', $true) and (Get-Item x).Delete()
function dotNet(words, st) {
  for (const w of words) {
    if (w.q0 || !/delete|write|create/i.test(w.t)) continue
    if (/\[scriptblock\]::create\(/i.test(w.t)) {
      if (/\b(irm|iwr|curl|wget|invoke-webrequest|invoke-restmethod|downloadstring)\b/i.test(w.t)) return add(st, DANGER, 'download-run', 'This downloads a script from the internet and runs it unseen', '')
      const text = /create\(\s*(['"])([\s\S]*)\1\s*\)$/i.exec(w.t)
      if (text) runText(text[2], child(st, 'ps'))
      continue
    }
    // [IO.File]::WriteAllText('x', '') leaves an empty file behind.
    const e = /\[(?:system\.)?io\.file\]::(?:writeall(?:text|lines|bytes)\((.+?),\s*(?:''|""|\$null|\[string\]::empty|@\(\))|create(?:text)?\(([^,]+))\s*\)/i.exec(w.t)
    if (e) {
      for (const x of lex(e[1] || e[2], 'ps').flatMap((s) => s.w)) for (const t of wordTargets(x, st)) emptied(t, st)
      continue
    }
    const com = /\.delete(folder|file)\(([\s\S]*?)(,\s*\$true)?\)$/i.exec(w.t)
    if (com) {
      deleteRule('remove-item', [...lex(com[2], 'ps').flatMap((s) => s.w), ...(com[1].toLowerCase() === 'folder' ? [{ t: '-Recurse', p: '-Recurse', q: false, q0: false, block: null }] : [])], st, null)
      continue
    }
    const m = /\[(?:system\.)?io\.(directory|file)\]::delete\(([\s\S]*)\)$/i.exec(w.t)
    if (m) {
      const parts = m[2].split(/,\s*\$true\s*$/i)
      const rec = m[1].toLowerCase() === 'directory' && parts.length > 1
      deleteRule('remove-item', [...lex(parts[0], 'ps').flatMap((s) => s.w), ...(rec ? [{ t: '-Recurse', p: '-Recurse', q: false, q0: false, block: null }] : [])], st, null)
      continue
    }
    const g = /^(\([\s\S]*\)|\$[\w:]+)\.delete\((.*)\)$/i.exec(w.t)
    if (g) {
      const word = { ...w, t: g[1], p: g[1] }
      deleteRule('remove-item', /true/i.test(g[2]) ? [word, { ...w, t: '-Recurse', p: '-Recurse' }] : [word], st, null)
    }
  }
}

function loopVar(args, st) {
  if (args[1] && args[1].p === 'in') {
    const parts = args.slice(2).map((w) => expandText(w.p, st))
    st.vars[args[0].p.toLowerCase()] = { l: parts.flatMap((v) => v.l).slice(0, 40), h: !parts.length || parts.some((v) => v.h) }
  }
}

function changeDir(args, seg, st, next) {
  const ops = args.filter((w) => w.p !== '--' && !/^\/d$/i.test(w.p) && !/^-(path|literalpath)$/i.test(w.p))
  const old = st.cwd
  const sure = seg.sep === '&&' || seg.sep === '||' || st.strict
  if (!ops.length) st.cwd = st.mode === 'ps' || st.mode === 'cmd' ? st.cwd : st.pl.homeShow
  else if (ops[0].p === '-') st.cwd = null
  else {
    const t = wordTargets(ops[0], st)[0]
    // A path longer than this is not a real folder.
    st.cwd = t && t.p && !t.hole && !t.g && t.show.length < 1000 ? t.show : null
  }
  // When cd fails and the script carries on, later commands run in the old folder.
  st.alt = sure || old === st.cwd ? null : old
  if (next === undefined) st.alt = null
}

const FD = new Set(['fd', 'fdfind'])
const FD_VALUE = /^(-[etdESjco]|--(extension|type|max-depth|exclude|size|threads|color|owner|changed-within|changed-before|base-directory))$/

function dispatch(name, args, seg, prev, st, next) {
  const run = (text, mode) => runText(text, child(st, mode))
  if (name === 'sh-text') return run(args.map((w) => w.t).join(' '), 'sh')
  if (DELETERS.has(name)) return deleteRule(name, args, st, prev)
  if (name === 'cd' || name === 'pushd' || name === 'chdir' || name === 'set-location' || name === 'sl' || name === 'push-location') return changeDir(args, seg, st, next)
  if (name === 'git') return gitRule(args, st, (t) => run(t, 'sh'))
  if (name === 'for' || name === 'select') return loopVar(args, st)
  if (name === 'set' && st.mode === 'sh' && args.some((w) => /^-[a-z]*e/.test(w.p))) {
    st.strict = true
    return
  }
  if (name === 'set' && st.mode === 'cmd' && args[0]) {
    const m = /^([^=]+)=(.*)$/.exec(args.map((w) => w.t).join(' '))
    if (m) st.vars[m[1].toLowerCase()] = expandText(m[2], st)
    return
  }
  if (['export', 'declare', 'local', 'readonly', 'typeset'].includes(name)) return assignSh(args.filter((w) => isAssign(w.p)), st)
  if (name === 'read') {
    for (const w of args) if (w.p[0] !== '-') st.vars[w.p.toLowerCase()] = (prev && prev.roots && { l: prev.roots.l, h: prev.roots.h }) || { l: [''], h: true }
    return
  }
  if (name === 'find') return findRule(args, st, (w, roots) => runItem(w, roots, st, seg))
  if (FD.has(name)) {
    const x = args.findIndex((w) => /^(-x|-X|--exec|--exec-batch)$/.test(w.p))
    if (x < 0) return
    const ops = args.slice(0, x).filter((w, i) => w.p[0] !== '-' && !(args[i - 1] && FD_VALUE.test(args[i - 1].p)))
    const all = (!ops.length || /^\.?\*?$/.test(ops[0].p)) && !args.slice(0, x).some((w) => /^(-e|--extension|-g|--glob|-S|--size|--changed)/.test(w.p))
    const roots = listRoots(ops.slice(1), '', st)
    const words = args.slice(x + 1)
    if (words.length && DELETERS.has(normName(words[0].p))) deletePiped({ roots, sel: !all, rec: true }, true, st)
    else runItem(words, roots, st, seg)
    return
  }
  if (name === 'tee' && !args.some((w) => /^(-a|--append)$/.test(w.p)) && (seg.redirs.some((r) => r.op === '<' && r.w.p === '/dev/null') || (prev && prev.text === ''))) {
    for (const w of args) for (const t of wordTargets(w, st)) emptied(t, st)
  }
  if (/^(set-content|sc|out-file)$/.test(name) && prev && prev.text === '') {
    for (const t of wordTargets(args.find((w) => w.q0 || w.t[0] !== '-') || { t: 'x', p: 'x' }, st)) emptied(t, st)
  }
  if (name === 'out-file' && !prev && !args.some((w) => /^-i/i.test(w.t))) {
    for (const t of wordTargets(args.find((w) => w.q0 || w.t[0] !== '-') || { t: 'x', p: 'x' }, st)) emptied(t, st)
  }
  if (name === 'xargs' || name === 'parallel') return xargs(args, prev, st, seg)
  if (name === 'alias') {
    for (const w of args) if (w.p.includes('=')) run(w.p.slice(w.p.indexOf('=') + 1))
    return
  }
  if (name === 'trap') return args[0] && args[0].p[0] !== '-' ? runText(args[0].p, { ...child(st), late: st.all }) : undefined
  if (name === 'eval') {
    if (seg.subs.some((s) => downloads(s.text, st))) return add(st, DANGER, 'download-run', 'This downloads a script from the internet and runs it unseen', '')
    run(args.map((w) => w.t).join(' '))
    if (!st.g.done && seg.subs.some((s) => /\bbase64\s+(-d|-D|--decode)\b|\bxxd\s+-r/.test(s.text) && expandText('$(' + s.text + ')', st).h)) add(st, DANGER, 'hidden-command', 'This runs commands that the guard cannot see', '')
    return
  }
  if (name === 'forfiles') {
    const c = args.findIndex((w) => /^\/c$/i.test(w.p))
    const p = args.findIndex((w) => /^\/p$/i.test(w.p))
    if (c >= 0 && /\b(del|erase|rd|rmdir)\b/i.test((args[c + 1] || { t: '' }).t)) {
      deleteRule('del', [{ ...args[c], t: '/s', p: '/s' }, p >= 0 ? args[p + 1] : { ...args[c], t: '.', p: '.' }], st, null)
    }
    return
  }
  if (SHELLS.has(name) || PSHELLS.has(name) || SCRIPTERS.test(name) || /^(cmd|iex|invoke-expression|source|\.|at|batch|start|start-process|saps|ssh|wsl|adb|su|script|docker|podman|docker-compose|kubectl|osascript|awk|gawk|lua|deno|bun|tsx|rscript)$/.test(name)) {
    shellRule(name, args, seg, prev, st, run)
    if (st.g.done) return
  }
  if (SQL_TOOLS.has(name)) {
    const here = seg.here.concat(seg.redirs.filter((r) => r.op === '<<<').map((r) => r.w.t), seg.redirs.filter((r) => r.op === '<').map((r) => st.files[r.w.p] || ''))
    sqlRule(name, args, st, here.concat(prev && prev.text ? [prev.text] : []))
  }
  if (/^(%|foreach-object)$/.test(name) && args[0] && /^delete$/i.test(args[0].t)) deleteRule('remove-item', [], st, prev)
  if (st.files[name] !== undefined && isScript(name)) run(st.files[name])
  else if (st.saved[name] && isScript(name)) add(st, DANGER, 'download-run', 'This downloads a script from the internet and runs it unseen', name)
  if ((name === 'clear-content' || name === 'clc') && prev && prev.roots && !args.some((w) => w.q0 || w.t[0] !== '-')) {
    for (const x of prev.roots.l) for (const t of targetsOfText(x, st)) emptied(t, st)
  }
  diskRule(name, args, st)
  fileRule(name, args, st)
  rareRule(name, args, st)
}

const isScript = (name) => /\.(sh|bash|ps1|bat|cmd|command)$/.test(name)

// Does this nested text start with a download?
export function downloads(text, st) {
  return lex(text, st.mode).some((s) => DOWNLOADERS.has(head(s.w, st.mode).name) || /downloadstring|downloadfile/i.test(s.w.map((w) => w.t).join(' ')))
}

const swap = (w, mark) => ({ ...w, t: w.t.split(mark).join('$_'), p: w.p.split(mark).join('$_') })

// Words that run once per listed file. {} becomes the list itself.
function runItem(words, roots, st, seg) {
  if (st.depth > MAX_DEPTH) return add(st, DANGER, 'too-deep', 'This command is nested too deeply for the guard to read', '')
  spend(words.length * 20)
  const c = child(st)
  c.item = roots
  c.argv = roots
  runWords(words.map((w) => swap(w, '{}')), { ...seg, redirs: [], subs: [], here: [] }, null, c)
}

const XARGS_V = new Set(['-I', '-n', '-P', '-L', '-d', '-s', '-E', '-a', '-i', '-J', '--max-args', '--max-procs', '--delimiter', '-j', '--jobs'])

function xargs(args, prev, st, seg) {
  let k = 0
  let mark = '{}'
  while (k < args.length && args[k].p[0] === '-') {
    if (args[k].p === '-I' && args[k + 1]) mark = args[k + 1].p
    else if (/^-I./.test(args[k].p)) mark = args[k].p.slice(2)
    k += XARGS_V.has(args[k].p) ? 2 : 1
  }
  const words = args.slice(k)
  if (!words.length) return
  const roots = (prev && prev.roots) || { l: [''], h: true }
  const inner = head(words, st.mode)
  if (DELETERS.has(inner.name)) {
    const marked = inner.args.filter((w) => w.p.includes(mark))
    if (marked.some((w) => w.p !== mark)) return runItem(words.map((w) => swap(w, mark)), roots, st, seg)
    const c = child(st)
    c.viaXargs = true
    return deleteRule(inner.name, inner.args.filter((w) => !w.p.includes(mark)), c, prev || { roots: null })
  }
  runItem(words.map((w) => swap(w, mark)), roots, st, seg)
}

