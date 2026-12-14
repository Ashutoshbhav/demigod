// Fill in ~, variables and {a,b} lists in a word, as far as the text allows.
// A value is { l: [texts], h: true when something in it could not be read }.
// An unreadable part is left out of the text, because an empty variable is the
// worst case: rm -rf "$DIR/" with an empty DIR is rm -rf /.
import { FRESH } from './paths.js'
import { decodeAscii, isWordChar, matchClose, spend } from './scan.js'

const MAX = 40

export const val = (l, h) => ({ l: Array.isArray(l) ? l : [l], h: !!h })
const HOLE = { l: [''], h: true }

function join(a, b) {
  const l = []
  for (const x of a.l) for (const y of b.l) if (l.length < MAX) l.push(x + y)
  return { l, h: a.h || b.h || a.l.length * b.l.length > MAX }
}

export function baseVars(pl) {
  const v = Object.create(null)
  const set = (names, text) => {
    for (const n of names) v[n] = text === null ? HOLE : val(text)
  }
  set(['home', 'userprofile'], pl.homeShow)
  set(['tmpdir', 'temp', 'tmp', 'runner_temp'], pl.tmpShow)
  set(['claude_project_dir'], pl.rootShow)
  if (pl.homeShow) {
    set(['localappdata'], pl.homeShow + '/AppData/Local')
    set(['profile'], pl.homeShow + '/Documents/PowerShell/profile.ps1')
    set(['appdata'], pl.homeShow + '/AppData/Roaming')
    set(['xdg_cache_home'], pl.homeShow + '/.cache')
    set(['xdg_config_home'], pl.homeShow + '/.config')
  }
  if (pl.scriptDir) {
    set(['psscriptroot'], pl.scriptDir)
    set(['pscommandpath'], pl.scriptDir + '/this')
  }
  set(['systemroot', 'windir'], 'C:/Windows')
  set(['systemdrive', 'homedrive'], 'C:')
  set(['programfiles'], 'C:/Program Files')
  set(['$', '!', '#', '?', 'random', 'ppid', 'uid', 'bashpid', 'pid'], '0')
  return v
}

function lookup(name, st) {
  let k = name.toLowerCase()
  if (k.startsWith('env:')) k = k.slice(4)
  else if (/^(global|script|local|private|using):/.test(k)) k = k.slice(k.indexOf(':') + 1)
  if (k === 'pwd' || (k === 'cd' && st.mode === 'cmd')) return st.cwd === null ? HOLE : val(st.cwd)
  if (k === '_' || k === 'psitem') return st.item || HOLE
  const v = st.vars[k]
  // Inside a function or a trap: use the value the script sets further down.
  if (st.late && st.late[k] && (v === undefined || v === st.base[k])) return st.late[k]
  return v || HOLE
}

const SELF = '["\']?\\$(?:0|\\{0\\}|BASH_SOURCE|\\{BASH_SOURCE(?:\\[0\\])?(?::-\\$0)?\\})["\']?'
const OWN_DIR = new RegExp('^dirname (?:-- )?(?:' + SELF + '|["\']?\\$\\((?:readlink -f|realpath)(?: --)? ' + SELF + '\\)["\']?)$')
const CD_PWD = /^cd (?:-P )?(?:-- )?(.+?)(?: ?&?> ?\/dev\/null(?: 2>&1)?)? ?(?:&&|;) ?pwd(?: -[PLW])?$/

// Commands inside $(...) whose answer is known from the text alone.
export function knownOutput(inner, st) {
  spend(80 + inner.length)
  if (/^\$[\w.:]+$/.test(inner.trim())) return expandText(inner.trim(), st)
  const t = inner.trim().replace(/\s+/g, ' ').replace(/ 2>(\/dev\/null|&1)$/, '')
  if (/^(pwd( -[PLW])?|get-location|\(get-location\)\.path|cygpath -[uwma] \.)$/i.test(t)) return lookup('pwd', st)
  if (OWN_DIR.test(t)) return st.pl.scriptDir ? val(st.pl.scriptDir) : HOLE
  const cd = t.length < 500 ? CD_PWD.exec(t) : null
  if (cd && !/[;|&]/.test(cd[1])) {
    const v = expandText(cd[1].replace(/^["']|["']$/g, ''), st)
    return v.h || /^([A-Za-z]:|[\\/])/.test(v.l[0]) || st.cwd === null ? v : val(v.l.map((x) => st.cwd + '/' + x))
  }
  if (/^mktemp\b/.test(t) || /^new-temporaryfile/i.test(t)) return val(st.pl.tmpShow + '/' + FRESH)
  if (/^git rev-parse --show-toplevel$/.test(t)) return st.pl.rootShow ? val(st.pl.rootShow) : HOLE
  if (/^(date|id|whoami|hostname|uname|nproc|get-date|get-random|git rev-parse|git describe|uuidgen|basename)\b/i.test(t)) return val('0')
  const doc = inner.length < 20000 ? /^\s*cat\s*<<-?\s*(['"]?)(\w+)\1[ \t]*\n([\s\S]*?)\n[ \t]*\2\s*$/.exec(inner) : null
  if (doc) return val(doc[3])
  const b64 = /^echo (?:-n )?(["']?)([\w+/=]+)\1 ?\| ?base64 (?:-d|-D|--decode)$/.exec(t)
  if (b64) {
    const plain = decodeAscii(b64[2])
    return plain === null ? HOLE : val(plain.trim())
  }
  const m = /^(?:echo|cygpath(?: -[a-z]+)?|realpath|readlink -f|resolve-path|which|command -v) (["']?)([^"'|;&<>]+)\1$/i.exec(t)
  if (m) return expandText(m[2], st)
  return HOLE
}

const PS_PATHY = /^\.(FullName|Path|ProviderPath|PSPath|ToString\(\))/i

// Expand ~, $NAME, ${NAME}, $env:NAME, %NAME% and a few known $(...) forms.
export function expandText(text, st) {
  spend(60 + text.length)
  let t = text
  let out = val('')
  if (t[0] === '~') {
    if (t.length === 1 || t[1] === '/' || t[1] === '\\') {
      out = st.pl.homeShow === null ? HOLE : val(st.pl.homeShow)
      t = t.slice(1)
    } else if (t[1] === '+' && (t.length === 2 || t[2] === '/')) {
      out = lookup('pwd', st)
      t = t.slice(2)
    } else if (t[1] === '-' || isWordChar(t[1])) return { l: ['/home/' + t.slice(1)], h: true }
  }
  const n = t.length
  let i = 0
  let lit = 0
  const flush = (to) => {
    if (to > lit) out = join(out, val(t.slice(lit, to)))
  }
  while (i < n) {
    const c = t[i]
    if (c !== '$' && c !== '%' && c !== '`') {
      i++
      continue
    }
    let end = i + 1
    let v = null
    if (c === '`') {
      const k = t.indexOf('`', i + 1)
      if (k > 0 && st.mode === 'sh') {
        v = knownOutput(t.slice(i + 1, k), st)
        end = k + 1
      }
    } else if (c === '%') {
      const k = t.indexOf('%', i + 1)
      if (k > i + 1 && /^[A-Za-z_()0-9~]+$/.test(t.slice(i + 1, k))) {
        const known = st.vars[t.slice(i + 1, k).toLowerCase()]
        if (known || st.mode === 'cmd') {
          v = t.slice(i + 1, k).toLowerCase() === 'cd' ? lookup('pwd', st) : known || HOLE
          end = k + 1
        }
      } else if (st.mode === 'cmd' && /^%{0,1}~?[a-z]*[A-Za-z]\b/.test(t.slice(i + 1))) {
        v = HOLE
        end = i + 1 + /^%{0,1}~?[a-z]*[A-Za-z]\b/.exec(t.slice(i + 1))[0].length
      }
    } else if (t[i + 1] === '(') {
      const k = matchClose(t, i + 1, st.mode)
      v = t[i + 2] === '(' ? val('0') : knownOutput(t.slice(i + 2, k), st)
      end = k + 1
    } else if (t[i + 1] === '{') {
      const k = t.indexOf('}', i)
      const body = t.slice(i + 2, k < 0 ? n : k)
      end = k < 0 ? n : k + 1
      const m = /^([A-Za-z_][\w:]*)(:?[-?=].*|%\/)?$/.exec(body)
      v = m ? lookup(m[1], st) : HOLE
      // ${NAME:-build} falls back to build.
      const or = m && m[2] && v.h ? /^:?([-=])(.+)$/.exec(m[2]) : null
      if (or && st.mode === 'sh') {
        v = expandText(or[2].replace(/^["']|["']$/g, ''), st)
        if (or[1] === '=') st.vars[m[1].toLowerCase()] = v
      }
      if (/^(0|BASH_SOURCE(\[0\])?)%\/\*$/.test(body) && st.pl.scriptDir) v = val(st.pl.scriptDir)
      if (m && m[2] === '%/') v = { l: v.l.map((x) => x.replace(/\/$/, '')), h: v.h }
    } else {
      let k = i + 1
      if (k < n && isWordChar(t[k]) && !(t[k] >= '0' && t[k] <= '9')) {
        while (k < n && (isWordChar(t[k]) || (st.mode === 'ps' && t[k] === ':' && isWordChar(t[k + 1] || ' ')))) k++
        v = lookup(t.slice(i + 1, k), st)
        end = k
        const me = st.mode === 'ps' ? /^\.MyCommand\.(Path|Definition|Source)\b/i.exec(t.slice(k, k + 30)) : null
        if (me && st.pl.scriptDir && /^myinvocation$/i.test(t.slice(i + 1, k))) {
          v = val(st.pl.scriptDir + '/this')
          end += me[0].length
        } else if (st.mode === 'ps') {
          const m = PS_PATHY.exec(t.slice(k))
          if (m) end += m[0].length
          else if (/^\.(Name|BaseName|Parent|Directory|DirectoryName)\b/.test(t.slice(k))) {
            v = HOLE
            end += /^\.\w+/.exec(t.slice(k))[0].length
          }
        }
      } else if (k < n && '$!#?'.includes(t[k])) {
        v = st.vars[t[k]] || HOLE
        end = k + 1
      } else if (k < n && /[0-9@*]/.test(t[k])) {
        v = st.argv || HOLE
        end = k + 1
      }
    }
    if (v) {
      flush(i)
      out = join(out, v)
      lit = end
    }
    i = end
  }
  flush(n)
  return out
}

// a{b,c}d to [abd, acd]. Only plain comma lists, at most MAX results.
export function expandBraces(text) {
  let list = [text]
  if (text.length > 4000) return list
  for (let round = 0; round < 4; round++) {
    const next = []
    let hit = false
    for (const t of list) {
      const m = /^([^{}]*(?:\$\{[^{}]*\}[^{}]*)*)\{([^{}]*,[^{}]*)\}([\s\S]*)$/.exec(t)
      if (m && !m[1].endsWith('$')) {
        hit = true
        for (const x of m[2].split(',')) if (next.length < MAX) next.push(m[1] + x + m[3])
      } else next.push(t)
    }
    list = next
    if (!hit) break
  }
  return list
}
