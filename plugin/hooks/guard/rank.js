// How bad is it to delete, move away or overwrite this path?
import { FRESH, LOOSE, SCRIPT, STRICT, absPath, isNull, isSecret, regenWild, same, systemPath, under, userCache } from './paths.js'
import { expandBraces, expandText } from './expand.js'
import { spend } from './scan.js'

export const SAFE = 0
export const CAUTION = 1
export const DANGER = 2

// Stand-in names never reach the person reading the question.
const plainName = (t) => {
  if (t.indexOf('~') < 0) return t
  return t.split(FRESH).join('a new temp folder').replace(/^.*~script~(\/this(\/\.\.)?)?/, "the script's folder")
}

const clip = (t) => {
  const x = plainName(String(t === null || t === undefined ? '' : t)).replace(/\s+/g, ' ').trim()
  return x.length > 140 ? x.slice(0, 137) + '...' : x
}

// Keep the worst finding. After the first danger the walk can stop.
// st.soft marks text that runs inside a throwaway container.
export function add(st, level, rule, reason, target) {
  const g = st.g
  if (st.soft && level === DANGER && !rule.startsWith('sql')) level = CAUTION
  if (level <= g.level) return
  g.level = level
  g.rule = rule
  g.target = clip(target)
  g.reason = g.target ? reason + ': ' + g.target : reason
  if (level === DANGER) g.done = true
}

// One path text to a target record. g is '' (no wildcard), 'all' or 'some'.
function toTarget(text, hole, cwd, st) {
  spend(200 + text.length + (cwd ? cwd.length * 2 : 0))
  let t = text.replace(/\\/g, '/').replace(/^["']+|["']+$/g, '').replace(/^(microsoft\.powershell\.core\/)?filesystem::/i, '')
  if (t.startsWith('//?/') || t.startsWith('//./')) t = t.slice(4)
  if (t === '') return { p: null, show: '', g: '', last: '', hole: true, unknown: true }
  const comps = t.split('/')
  while (comps.length > 1 && comps[comps.length - 1] === '') comps.pop()
  const last = comps[comps.length - 1].toLowerCase()
  const at = comps.findIndex((c) => /[*?[]/.test(c))
  let base = t
  let g = ''
  if (at >= 0) {
    base = comps.slice(0, at).join('/')
    if (base === '') base = t[0] === '/' ? '/' : '.'
    g = at === comps.length - 1 && /^(\*+|\.\*|\*\.\*|\.\[.*\]\*|\?\*|\.\?\*|\.\.\?\*)$/.test(last) ? 'all' : 'some'
  }
  let a = absPath(base)
  if (!a) {
    if (cwd === null) return { p: null, show: t, g, last, hole, unknown: true }
    a = absPath(cwd + '/' + base)
    if (!a) return { p: null, show: t, g, last, hole, unknown: true }
  }
  const show = g ? a.show.replace(/\/$/, '') + '/' + comps.slice(at).join('/') : a.show
  return { p: a.p, show, g, last, hole, unknown: false }
}

// Bash drops a backslash before a letter, but C:\Users typed in bash is meant
// as a path, so keep the backslashes when the word is clearly a Windows path.
export function pathText(w, mode) {
  if (mode !== 'sh' || w.t === w.p) return w.t
  return /^([A-Za-z]:|\.{1,2}|~|\$\w+|%\w+%)?\\|^["']?[A-Za-z]:\\|\\.*\\/.test(w.t) ? w.t : w.p
}

export function targetsOfText(text, st, brace) {
  const out = []
  for (const piece of brace ? expandBraces(text) : [text]) {
    const v = expandText(piece, st)
    for (const x of v.l) {
      const t = toTarget(x, v.h, st.cwd, st)
      if (v.h) t.raw = piece
      out.push(t)
      // After "cd x; rm -rf *" the delete still runs when the cd failed.
      if (!t.unknown && st.alt && !absPath(x.replace(/^["']/, ''))) out.push(toTarget(x, v.h, st.alt, st))
    }
  }
  return out
}

export const targetsOf = (w, st) => targetsOfText(pathText(w, st.mode), st, w.brace)

const GIT_PARTS = new Set(['rebase-merge', 'rebase-apply', 'hooks', 'index.lock', 'lfs', 'worktrees'])

export function zoneOf(p, st) {
  const pl = st.pl
  const root = pl.root
  if (p.length < 2) return 'root'
  if (pl.home && under(p, [...pl.home, '.demigod'])) return 'memory'
  if (isSecret(p, pl)) return 'secret'
  if (p.includes(FRESH)) return 'temp'
  for (const t of pl.temps) if (under(p, t) && p.length > t.length) return 'temp'
  if (root) {
    if (same(p, root)) return 'project-root'
    if (under(root, p)) return 'above'
    if (under(p, root)) {
      if (p[root.length] !== '.git') return 'project'
      return GIT_PARTS.has(p[root.length + 1]) ? 'project' : 'git'
    }
  }
  for (const t of pl.temps) if (same(p, t)) return 'temp-root'
  if (pl.home && under(pl.home, p)) return 'home'
  if (systemPath(p)) return 'system'
  if (userCache(p, pl)) return 'cache'
  return 'outside'
}

const WHOLE = {
  root: 'a whole drive',
  home: 'the home folder or a folder that holds it',
  above: 'a folder that holds this whole project',
  git: "the project's git history",
  secret: 'passwords or sign-in keys',
  memory: 'the saved memory of this plugin',
  system: 'part of the operating system',
  'project-root': 'the whole project folder',
  'temp-root': 'the whole temp folder, which other programs use',
}

const rebuilt = (t, root) => {
  const inside = t.p.slice(root ? root.length : 1)
  return inside.some((c) => STRICT.has(c) || LOOSE.has(c))
}

// Judge one delete. rec: the delete goes into folders. Returns [level, rule, text].
export function judge(t, rec, st, verb) {
  const v = verb || 'deletes'
  if (t.unknown || t.hole) {
    if (!rec) {
      const z = t.unknown ? '' : zoneOf(t.p, st)
      if (z === 'secret' || z === 'memory') return [DANGER, 'delete-' + z, `This ${v} ${WHOLE[z]}`]
      return [CAUTION, 'delete-unknown', `This ${v} a file whose name the guard cannot work out`]
    }
    if (STRICT.has(t.last)) return [CAUTION, 'delete-rebuildable', `This ${v} a folder that tools can rebuild`]
    if (!t.hole && !t.g && LOOSE.has(t.last)) return [CAUTION, 'delete-rebuildable', `This ${v} a folder that tools can rebuild`]
    if (!t.unknown && zoneOf(t.p, st) === 'temp') return [CAUTION, 'delete-temp', `This ${v} something in the temp folder`]
    return [DANGER, 'delete-unknown', `This ${v} a whole folder, and the guard cannot work out which one`]
  }
  if (!t.g && !rec && isNull(t.p)) return [SAFE, '', '']
  if (!t.g && rec && t.p[t.p.length - 1] === SCRIPT) return [DANGER, 'delete-unknown', `This ${v} the whole folder that holds this script`]
  const z = zoneOf(t.p, st)
  if (t.g) return judgeWild(t, z, rec, st, v)
  if (z === 'secret' && t.last.startsWith('known_hosts')) return [CAUTION, 'delete-file', `This ${v} the list of known SSH hosts`]
  if (!rec && (z === 'project-root' || z === 'above' || z === 'home' || z === 'temp-root' || z === 'root')) {
    return [CAUTION, 'delete-file', `This ${v} a file or an empty folder`]
  }
  if (!rec && z === 'git') return [CAUTION, 'delete-file', `This ${v} a file inside the git folder`]
  if (WHOLE[z]) return [DANGER, 'delete-' + z, `This ${v} ${WHOLE[z]}`]
  if (z === 'temp' || z === 'cache') return [CAUTION, 'delete-' + z, `This ${v} something in a ${z} folder`]
  if (z === 'project') {
    const child = t.p.length === st.pl.root.length + 1
    if (rec && child && st.pl.noGit && !rebuilt(t, st.pl.root)) {
      return [DANGER, 'delete-no-git', `This ${v} a folder in a project that has no git to bring it back`]
    }
    return [CAUTION, 'delete-project', rec ? `This ${v} a folder inside this project` : `This ${v} a file inside this project`]
  }
  if (!rec) return [CAUTION, 'delete-file', `This ${v} one file outside this project`]
  if (STRICT.has(t.last)) return [CAUTION, 'delete-rebuildable', `This ${v} a folder that tools can rebuild`]
  return [DANGER, 'delete-outside', `This ${v} a folder outside this project`]
}

function judgeWild(t, z, rec, st, v) {
  const root = st.pl.root
  if (z === 'temp' || z === 'cache') return [CAUTION, 'delete-' + z, `This ${v} something in a ${z} folder`]
  if (z === 'temp-root' && t.g === 'some') return [CAUTION, 'delete-temp', `This ${v} something in the temp folder`]
  if (STRICT.has(t.last)) return [CAUTION, 'delete-rebuildable', `This ${v} folders that tools can rebuild`]
  if (z === 'project' || z === 'project-root') {
    if (LOOSE.has(t.last) || regenWild(t.last) || rebuilt(t, root)) {
      return [CAUTION, 'delete-rebuildable', `This ${v} files that tools can rebuild`]
    }
    if (!rec) return [CAUTION, 'delete-project', `This ${v} several files inside this project`]
    if (z === 'project-root' && t.g === 'all') return [DANGER, 'delete-project-root', `This ${v} everything in the project folder`]
    return [DANGER, 'delete-wildcard', `This ${v} whole folders by wildcard, which can match more than you expect`]
  }
  if (z === 'outside' || z === 'home' || z === 'above') return [DANGER, 'delete-outside', `This ${v} many files outside this project`]
  return [DANGER, 'delete-' + z, `This ${v} ${WHOLE[z]}`]
}

// Judge a list of targets and record the worst. strict: one file outside the
// project is already danger (used for scripts, where nobody typed the name).
export function deleteTargets(list, rec, st, strict) {
  let far = 0
  for (const t of list) {
    const [level, rule, text] = judge(t, rec, st)
    if (strict && rule === 'delete-file' && t.p && zoneOf(t.p, st) === 'outside') add(st, DANGER, 'delete-outside', 'This script deletes a file outside this project', t.show)
    add(st, level, rule, text, t.show && !t.raw ? t.show : t.raw || t.show)
    if (rule === 'delete-file') far++
    if (st.g.done) return
  }
  if (far > 3) add(st, DANGER, 'delete-many', `This deletes ${far} files outside this project`, list[0].show)
}

// A file is left empty. Inside the project and temp that is everyday work.
export function emptied(t, st) {
  if (!t.p || t.hole || isNull(t.p)) return
  const z = zoneOf(t.p, st)
  const many = !!t.g && (z === 'home' || z === 'above' || z === 'root')
  if (z === 'outside' || z === 'system' || many) add(st, DANGER, 'empty-file', t.g ? 'This empties many files outside this project' : 'This empties a file outside this project', t.show)
}

const PROFILE = /^\.(bashrc|zshrc|profile|bash_profile|bash_login|zprofile|zshenv|bash_aliases|gitconfig|vimrc|tmux\.conf)$/

// "> ~/.bashrc" with new text still throws the old settings away.
export function replaceProfile(t, st) {
  if (t.p && !t.hole && PROFILE.test(t.last) && zoneOf(t.p, st) === 'outside') add(st, DANGER, 'overwrite-settings', 'This replaces your whole settings file instead of adding to it', t.show)
}

// Judge an overwrite of a file. append: text is added, nothing is lost.
export function overwrite(t, append, st) {
  const dev = /^\/dev\/(sd|hd|nvme|vd|xvd|mmcblk|disk|rdisk|mapper|dm-)/.test(t.show.toLowerCase()) || /physicaldrive/i.test(t.show)
  if (dev) return add(st, DANGER, 'disk-write', 'This writes over a whole disk', t.show)
  if (t.unknown || !t.p) return
  const z = zoneOf(t.p, st)
  if (z === 'memory') return add(st, append ? CAUTION : DANGER, 'overwrite-memory', 'This overwrites the saved memory of this plugin', t.show)
  if (z === 'secret') {
    const mild = append || t.last.startsWith('known_hosts')
    return add(st, mild ? CAUTION : DANGER, 'overwrite-secret', 'This overwrites passwords or sign-in keys', t.show)
  }
}
