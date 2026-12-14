// Deletes in all their spellings: rm, Remove-Item, rd, del, find -delete,
// mirror copies and moves into the temp folder.
import { CAUTION, DANGER, add, deleteTargets, judge, pathText, targetsOf, targetsOfText, zoneOf } from './rank.js'
import { STRICT, regenWild } from './paths.js'
import { normName, shortHas, splitArgs } from './words.js'
import { expandText } from './expand.js'
import { psTargets } from './psval.js'

export const DELETERS = new Set(['rm', 'rmdir', 'unlink', 'del', 'erase', 'rd', 'remove-item', 'ri', 'shred', 'srm', 'sdelete', 'rimraf', 'del-cli', 'grm'])

const PS_TAKES = ['include', 'exclude', 'filter', 'erroraction', 'ea', 'stream', 'credential', 'warningaction', 'errorvariable', 'ev', 'outvariable']

// More names than this in one delete is past what a person would type.
const MAX_TARGETS = 3000

export const wordTargets = (w, st) => (st.mode === 'ps' ? psTargets(w, st) : targetsOf(w, st))

// Read the options of a delete command in any of the three shells.
function readArgs(name, args, st) {
  const r = { rec: false, dry: false, ops: [], cmdStyle: false }
  const ps = st.mode === 'ps'
  const slash = ['del', 'erase', 'rd', 'rmdir', 'ri', 'rm'].includes(name)
  let end = false
  for (let i = 0; i < args.length; i++) {
    const w = args[i]
    let t = ps ? w.t : w.p
    if (!ps && t[0] === '$' && !w.q) {
      // FLAGS=-rf; rm $FLAGS x
      const v = expandText(t, st)
      if (!v.h && v.l.length === 1 && v.l[0][0] === '-') t = v.l[0]
    }
    if (!end && slash && /^\/{1,2}[a-zA-Z](:[-\w]*)?$/.test(t) && (name !== 'rm' || ps)) {
      r.cmdStyle = true
      if (/^\/+s$/i.test(t)) r.rec = true
      continue
    }
    if (!end && t === '--') {
      end = true
      continue
    }
    if (ps && !w.q0 && /^@\w+$/.test(t)) {
      // Options packed in a variable: what they delete cannot be read here.
      r.rec = true
      r.ops.push({ ...w, t: '$unknown_options', p: '$unknown_options' })
      continue
    }
    if (end || t[0] !== '-' || t.length < 2 || (ps && w.q0)) {
      if (w.block === null) r.ops.push(w)
      continue
    }
    if (ps) {
      const [pn, ...more] = t.slice(1).toLowerCase().split(':')
      const v = more.join(':')
      if ('recurse'.startsWith(pn)) r.rec = r.rec || !/^\$?(false|0)$/.test(v)
      else if ('whatif'.startsWith(pn) || pn === 'wi') r.dry = !/^\$?(false|0)$/.test(v)
      else if (/^[rfvi]+$/.test(pn) && pn.includes('r')) r.rec = true
      else if (!v && PS_TAKES.some((x) => x === pn || (pn.length > 2 && x.startsWith(pn)))) i++
      else if (v && ('path'.startsWith(pn) || 'literalpath'.startsWith(pn))) r.ops.push({ ...w, t: t.slice(pn.length + 2), p: t.slice(pn.length + 2) })
    } else if (t[1] === '-') {
      if ('--recursive'.startsWith(t) && t.length > 4) r.rec = true
      if (t === '--dry-run') r.dry = true
      if (t === '--glob') continue
    } else if (/[rR]/.test(t)) r.rec = true
  }
  return r
}

const NOT_FILES = /^(env|variable|function|alias):/i
const REGISTRY = /^(hklm|hkcu|hkcr|hku|hkcc):|^(microsoft\.powershell\.core\/|microsoft\.powershell\.core\\)?registry::/i

export function deleteRule(name, args, st, prev) {
  const r = readArgs(name, args, st)
  if (r.dry) return
  if (name === 'rimraf' || name === 'del-cli' || (r.rec && name === 'rmdir' && !r.cmdStyle && st.mode === 'sh')) r.rec = name !== 'rmdir'
  let list = []
  for (const w of r.ops) {
    if (NOT_FILES.test(w.t)) continue
    if (REGISTRY.test(w.t)) {
      add(st, r.rec ? DANGER : CAUTION, 'delete-registry', r.rec ? 'This deletes a whole branch of the Windows registry' : 'This changes the Windows registry', w.t)
      continue
    }
    for (const t of wordTargets(w, st)) list.push(t)
    if (list.length > MAX_TARGETS) return add(st, DANGER, 'delete-many', 'This deletes more names than the guard can check one by one', list[0].show)
  }
  if (prev && (!r.ops.length || st.viaXargs)) {
    if (prev.roots) deletePiped(prev, r.rec, st)
    else if (st.mode === 'ps' || st.viaXargs) {
      add(st, r.rec ? DANGER : CAUTION, 'delete-unknown', 'This deletes files picked by another command, and the guard cannot see which')
    }
    if (!r.ops.length || st.g.done) return
  }
  if (name === 'shred' || name === 'srm' || name === 'sdelete') {
    for (const t of list) {
      if (t.p && !t.hole && zoneOf(t.p, st) === 'temp') continue
      return add(st, DANGER, 'shred', 'This destroys a file so that it can never be brought back', t.raw || t.show)
    }
  }
  // "del C:\Data" empties that folder, so a name with no dot counts as a folder.
  if (r.cmdStyle && (name === 'del' || name === 'erase') && !r.rec) {
    for (const t of list) if (t.p && !t.g && !t.last.includes('.') && zoneOf(t.p, st) === 'outside') r.rec = true
  }
  if (name === 'del' && r.rec) {
    // del /s removes matching files below a folder: judge it like find -delete.
    for (const t of list) if (t.p && t.g === 'some' && ['project', 'project-root'].includes(zoneOf(t.p, st))) r.rec = false
  }
  deleteTargets(list, r.rec, st)
}

// Deletes fed by a list: find ... | xargs rm, Get-ChildItem ... | Remove-Item.
export function deletePiped(prev, rec, st) {
  for (const s of prev.roots.l) {
    const list = targetsOfText(s, st)
    for (const t of list) {
      if (prev.roots.h) t.hole = true
      judgeSelected(t, rec || prev.rec, prev.sel, st)
    }
  }
}

// sel: the list was narrowed by a name, a date or a size.
function judgeSelected(t, rec, sel, st) {
  const z = t.p ? zoneOf(t.p, st) : ''
  if (sel && !t.hole && (z === 'project' || z === 'project-root')) return add(st, CAUTION, 'delete-project', 'This deletes matching files inside this project', t.show)
  if (sel && STRICT.has(t.last)) return add(st, CAUTION, 'delete-rebuildable', 'This deletes folders that tools can rebuild', t.show)
  deleteTargets([t], rec || (!!t.g && z !== 'project' && z !== 'temp'), st)
}

const FIND_PICK = new Set(['-name', '-iname', '-path', '-ipath', '-wholename', '-regex', '-iregex', '-mtime', '-mmin',
  '-atime', '-ctime', '-newer', '-newermt', '-size', '-empty', '-user', '-perm'])

// Read find: where it looks and whether it picks only some files.
export function readFind(args) {
  const roots = []
  let k = 0
  while (k < args.length && /^-[HLPO]/.test(args[k].p)) k++
  for (; k < args.length; k++) {
    const t = args[k].p
    if (t[0] === '-' || t === '!' || t === '(') break
    roots.push(args[k])
  }
  let sel = false
  let pattern = ''
  for (; k < args.length; k++) {
    const t = args[k].p.toLowerCase()
    if (!FIND_PICK.has(t)) continue
    const before = args[k - 1] ? args[k - 1].p : ''
    const v = args[k + 1] ? args[k + 1].p : ''
    if (before === '!' || before === '-not' || /^[*.]*$/.test(v)) continue
    sel = true
    if (/name$/.test(t)) pattern = v
  }
  return { roots, sel, pattern }
}

const here = { t: '.', p: '.', q: false, q0: false, brace: false, block: null }

export function listRoots(words, pattern, st) {
  const l = []
  let h = false
  for (const w of words.length ? words : [here]) {
    for (const t of wordTargets(w, st)) {
      if (t.unknown || t.hole) h = true
      const base = t.show || ''
      l.push(t.g ? base : base.replace(/\/$/, '') + '/' + (pattern || '*'))
    }
  }
  return { l, h }
}

// runWords: classify the command behind -exec.
export function findRule(args, st, runWords) {
  const f = readFind(args)
  const low = args.map((w) => w.p.toLowerCase())
  const roots = listRoots(f.roots, f.pattern, st)
  if (low.includes('-delete')) deletePiped({ roots, sel: f.sel, rec: true }, true, st)
  for (let k = 0; k < low.length; k++) {
    if (!['-exec', '-execdir', '-ok', '-okdir'].includes(low[k])) continue
    let e = k + 1
    while (e < low.length && low[e] !== ';' && low[e] !== '+') e++
    const words = args.slice(k + 1, e)
    if (!words.length) continue
    const nm = normName(words[0].p)
    if (DELETERS.has(nm)) deletePiped({ roots, sel: f.sel, rec: shortHas(splitArgs(words.slice(1)).flags, 'r') || !f.sel }, false, st)
    else runWords(words, roots)
    k = e
  }
}

const looksLikeFile = (t) => /[^.]\.[a-z0-9]{1,8}$/.test(t.last) && !STRICT.has(t.last)

// mv: losing a folder into temp, or moving the project or a key file away.
export function moveRule(srcs, dst, st) {
  const to = dst ? wordTargets(dst, st) : []
  const gone = to.some((t) => t.p && (/^\/dev\/null$/.test(t.show) || ['temp', 'temp-root'].includes(zoneOf(t.p, st))))
  for (const w of srcs) {
    for (const t of wordTargets(w, st)) {
      if (!t.p) continue
      const z = zoneOf(t.p, st)
      if (z === 'memory') add(st, DANGER, 'move-memory', 'This moves away the saved memory of this plugin', t.show)
      else if (['root', 'home', 'system'].includes(z) && !t.g) add(st, DANGER, 'move-' + z, 'This moves a folder your computer needs', t.show)
      else if (z === 'secret') add(st, gone ? DANGER : CAUTION, 'move-secret', 'This moves passwords or sign-in keys', t.show)
      else if (gone && z !== 'temp' && !(z === 'outside' && !t.g && looksLikeFile(t))) {
        const [level, rule, text] = judge(t, true, st, 'moves into the temp folder')
        if (!t.hole) add(st, level, rule.replace('delete', 'move'), text, t.show)
      }
    }
  }
}

// rsync --delete, robocopy /MIR: the target ends up as a copy of the source.
export function mirrorRule(word, st, remote) {
  if (remote) return add(st, DANGER, 'mirror-remote', 'This deletes files on another machine that are not in the source folder', pathText(word, st.mode))
  for (const t of wordTargets(word, st)) {
    const [level, rule] = judge({ ...t, g: '' }, true, st)
    if (level) add(st, level, rule.replace('delete', 'mirror'), 'This makes one folder an exact copy of another and deletes everything extra in', t.show || t.raw)
    if (regenWild(t.last)) return
  }
}
