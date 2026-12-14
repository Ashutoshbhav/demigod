// Reads just enough Python, JavaScript, Perl, Ruby and PHP to find strings and
// work out simple path expressions. Unknown parts become the HOLE mark.
import { isDigit, isLetter, isWordChar, spend } from './scan.js'
import { FRESH } from './paths.js'

export const HOLE = '\u0001'
const unknown = () => [HOLE]

// Returns the code with strings and comments blanked out, plus a map from the
// start of each string to its end and text.
export function maskCode(code, lang) {
  const n = code.length
  const lits = new Map()
  const out = []
  let from = 0
  let i = 0
  const blank = (a, b) => {
    out.push(code.slice(from, a), ' '.repeat(Math.max(0, b - a)))
    from = b
  }
  let noPattern = 0
  while (i < n) {
    const c = code[i]
    const nx = code[i + 1]
    if ((c === '#' && lang !== 'node' && !(lang === 'perl' && code[i - 1] === '$')) || (c === '/' && nx === '/' && (lang === 'node' || lang === 'php') && code[i - 1] !== ':')) {
      const k = code.indexOf('\n', i)
      const e = k < 0 ? n : k
      blank(i, e)
      i = e
    } else if (c === '/' && nx === '*' && (lang === 'node' || lang === 'php')) {
      const k = code.indexOf('*/', i + 2)
      const e = k < 0 ? n : k + 2
      blank(i, e)
      i = e
    } else if (c === '/' && lang === 'node' && i >= noPattern && /(^|[(,=:[!&|?{};+\n]|\breturn|=>)\s*$/.test(code.slice(Math.max(0, i - 12), i))) {
      // A pattern such as /["']/ : its quotes do not start a string.
      let j = i + 1
      let set = false
      while (j < n && code[j] !== '\n' && (set || code[j] !== '/')) {
        if (code[j] === '\\') j++
        else if (code[j] === '[') set = true
        else if (code[j] === ']') set = false
        j++
      }
      if (code[j] === '/') blank(i + 1, j)
      else noPattern = j
      i = code[j] === '/' ? j + 1 : i + 1
    } else if (c === '"' || c === "'" || (c === '`' && lang !== 'py')) {
      const long = lang === 'py' && nx === c && code[i + 2] === c
      const pre = lang === 'py' ? /[a-zA-Z]{0,2}$/.exec(code.slice(Math.max(0, i - 2), i))[0].toLowerCase() : ''
      const raw = pre.includes('r')
      let j = i + (long ? 3 : 1)
      const a = j
      while (j < n) {
        if (code[j] === '\\') {
          j += 2
          continue
        }
        if (long ? code.startsWith(c + c + c, j) : code[j] === c) break
        j++
      }
      const e = Math.min(n, j + (long ? 3 : 1))
      let text = code.slice(a, Math.min(j, n))
      if (!raw) text = text.replace(/\\([\\'"`$])/g, '$1')
      lits.set(i, { end: e, text, fmt: pre.includes('f') || (c === '`' && lang === 'node'), tick: c === '`', q: c })
      blank(i + 1, Math.max(i + 1, e - 1))
      i = e
    } else i++
  }
  out.push(code.slice(from))
  return { code, mask: out.join(''), lits, lang, vars: Object.create(null) }
}

const cross = (a, b, sep) => {
  const l = []
  for (const x of a) for (const y of b) if (l.length < 40) l.push(sep ? x.replace(/[\\/]+$/, '') + sep + y.replace(/^[\\/]+(?=.)/, '') : x + y)
  return l
}

// Find every bracket's partner in one pass, the first time one is needed.
function pairs(m) {
  const out = new Map()
  const open = []
  for (let j = 0; j < m.length; j++) {
    const c = m[j]
    if (c === '(' || c === '[' || c === '{') open.push(j)
    else if ((c === ')' || c === ']' || c === '}') && open.length) out.set(open.pop(), j)
  }
  return out
}

// s.mask[i] is an opening bracket. One call is read for at most 6000 characters.
export function closeOf(s, i) {
  if (!s.close) s.close = pairs(s.mask)
  const stop = Math.min(s.mask.length, i + 6000)
  const at = s.close.get(i)
  return at === undefined || at > stop ? stop : at
}

const ENV = (name, st) => {
  const v = st.vars[name.toLowerCase()]
  return v && !v.h ? v.l : unknown()
}

const SAME = /^(str|string|abspath|realpath|normpath|fspath|expanduser|expandvars|path|purepath|posixpath|windowspath|resolve|normalize|normpath|glob|globsync|iglob|sync|expand_path|sorted|list|set|tuple|reversed|from|shellescape|quote|absolute|fileurltopath)$/
const KEEP = /^(resolve|absolute|expanduser|as_posix|strip|trim|tostring|rstrip|sort|filter|map|slice)$/

function literal(l, s, st) {
  const t = l.text
  if (!l.fmt && !(s.lang !== 'py' && s.lang !== 'node' && l.q === '"')) return [t]
  let out = ['']
  let at = 0
  const re = s.lang === 'py' ? /\{([^{}]*)\}/g : s.lang === 'node' ? /\$\{([^{}]*)\}/g : /#\{([^{}]*)\}|\$(\w+)/g
  for (let m = re.exec(t); m; m = re.exec(t)) {
    const name = (m[1] || m[2] || '').trim()
    let v = s.vars[name] || unknown()
    const sub = maskCode(name, s.lang)
    if (!s.vars[name] && /[(.[]/.test(name)) {
      sub.vars = s.vars
      v = value(sub, 0, st, 1).v
    }
    out = cross(cross(out, [t.slice(at, m.index)]), v)
    at = m.index + m[0].length
  }
  return cross(out, [t.slice(at)])
}

// Evaluate the expression that starts at i. Returns { v: [texts], end }.
export function value(s, i, st, depth) {
  const d = depth || 0
  let r = term(s, i, st, d)
  for (let guard = 0; guard < 30; guard++) {
    let j = r.end
    while (j < s.mask.length && (s.mask[j] === ' ' || s.mask[j] === '\t')) j++
    const c = s.mask[j]
    if (c === '+' || (c === '.' && (s.lang === 'perl' || s.lang === 'php') && /[\s'"$]/.test(s.mask[j + 1] || ''))) {
      const b = term(s, j + 1, st, d)
      r = { v: cross(r.v, b.v), end: b.end }
    } else if (c === '/' && s.lang === 'py' && s.mask[j + 1] !== '/') {
      const b = term(s, j + 1, st, d)
      r = { v: cross(r.v, b.v, '/'), end: b.end }
    } else return r
  }
  return r
}

// The opening bracket that belongs to the closing one at i, or -1.
export function openOf(s, i) {
  if (!s.close) s.close = pairs(s.mask)
  if (!s.open) s.open = new Map([...s.close].map(([a, b]) => [b, a]))
  const at = s.open.get(i)
  return at === undefined ? -1 : at
}

// Split call arguments at top-level commas. Returns start indexes and ends.
export function argsOf(s, open) {
  const end = closeOf(s, open)
  spend(50 + (end - open) / 4)
  const out = []
  let a = open + 1
  for (let j = open + 1; j < end; j++) {
    const c = s.mask[j]
    if (c === '(' || c === '[' || c === '{') j = closeOf(s, j)
    else if (c === ',') {
      out.push([a, j])
      a = j + 1
    }
  }
  if (s.mask.slice(a, end).trim() !== '') out.push([a, end])
  return { list: out, end }
}

function term(s, start, st, d) {
  spend(50)
  const m = s.mask
  let i = start
  while (i < m.length && /\s/.test(m[i])) i++
  if (d > 8 || i >= m.length) return { v: unknown(), end: i }
  let r
  const pre = /^[rRbBuUfF]{1,2}(?=['"])/.exec(m.slice(i, i + 3))
  if (pre && s.lang === 'py') i += pre[0].length
  const c = m[i]
  if (s.lits.has(i)) {
    const l = s.lits.get(i)
    r = { v: literal(l, s, st), end: l.end }
  } else if (c === '(') {
    const e = closeOf(s, i)
    r = { v: value(s, i + 1, st, d + 1).v, end: e + 1 }
  } else if (c === '[') {
    const a = argsOf(s, i)
    r = { v: a.list.flatMap((x) => value(s, x[0], st, d + 1).v).slice(0, 40), end: a.end + 1 }
    if (!r.v.length) r.v = unknown()
  } else if (isLetter(c) || c === '_' || c === '$' || c === '@' || c === '\\') r = name(s, i, st, d)
  else return { v: unknown(), end: i + (isDigit(c) ? 1 : 0) }
  return suffix(s, r, st, d)
}

function name(s, i, st, d) {
  const m = s.mask
  let j = i
  while (j < m.length && (isWordChar(m[j]) || m[j] === '$' || m[j] === '@' || m[j] === '\\' || (m[j] === '.' && isWordChar(m[j + 1] || ' ')) || (m[j] === ':' && m[j + 1] === ':') || (m[j] === ':' && m[j - 1] === ':'))) j++
  const full = m.slice(i, j)
  if (s.vars[full.replace(/^\$/, '')]) return { v: s.vars[full.replace(/^\$/, '')], end: j }
  const low = full.toLowerCase()
  const home = st.pl.homeShow ? [st.pl.homeShow] : unknown()
  if (/^(os|path)\.devnull$/.test(low)) return { v: ['/dev/null'], end: j }
  // The script's own file and folder.
  if (st.pl.scriptDir) {
    if (low === '__dirname' || low === 'import.meta.dirname' || low === '__dir__') return { v: [st.pl.scriptDir], end: j }
    if (low === '__file__' || low === '__filename' || low === 'import.meta.url' || low === 'import.meta.filename') return { v: [st.pl.scriptDir + '/this'], end: j }
    const url = low === 'new' ? /^\s+(?:url\.)?URL\s*\(/.exec(m.slice(j, j + 30)) : null
    if (url) {
      const u = argsOf(s, j + url[0].length - 1)
      if (u.list.length === 2 && /import\.meta\.url/.test(m.slice(u.list[1][0], u.list[1][1]))) return { v: value(s, u.list[0][0], st, d + 1).v.map((x) => st.pl.scriptDir + '/' + x), end: u.end + 1 }
    }
  }
  const env = /^(?:process\.env\.|\$env\.)(\w+)$/i.exec(full)
  if (env) return { v: ENV(env[1], st), end: j }
  const last = low.replace(/^.*(\.|::)/, '')
  // name.method(...) on a known variable
  const dot = full.lastIndexOf('.')
  if (dot > 0 && !/^(path|os|fs|shutil)$/.test(full.slice(0, dot)) && s.vars[full.slice(0, dot).replace(/^\$/, '')]) return suffix(s, { v: s.vars[full.slice(0, dot).replace(/^\$/, '')], end: i + dot }, st, d)
  if (m[j] === '[' || m[j] === '{') {
    const a = argsOf(s, j)
    const v = a.list.length ? value(s, a.list[0][0], st, d + 1).v : unknown()
    if (/(^|\.)(environ|env|\$_env|\$env)$/i.test(full)) return { v: ENV(v[0], st), end: a.end + 1 }
    if (last === 'dir') return { v, end: a.end + 1 }
    return { v: unknown(), end: a.end + 1 }
  }
  if (low === 'dir.pwd' || low === 'dir.home') return { v: low === 'dir.pwd' ? [st.cwd || HOLE] : home, end: j }
  if (low === 'dir.tmpdir') return { v: [st.pl.tmpShow], end: j }
  if (m[j] !== '(') return { v: unknown(), end: j }
  const a = argsOf(s, j)
  const end = a.end + 1
  const arg = (k) => (a.list[k] ? value(s, a.list[k][0], st, d + 1).v : unknown())
  if (last === 'home' || last === 'homedir') return { v: home, end }
  if (last === 'cwd' || last === 'getcwd') return { v: [st.cwd || HOLE], end }
  if (last === 'gettempdir' || last === 'tmpdir' || last === 'sys_get_temp_dir') return { v: [st.pl.tmpShow], end }
  if (/^(mkdtemp|mkdtempsync|mkstemp|temporarydirectory|namedtemporaryfile|mktmpdir|tempdir|tempfile)$/.test(last)) return { v: [st.pl.tmpShow + '/' + FRESH], end }
  if (last === 'getenv' || /environ\.get$/.test(low)) return { v: ENV(arg(0)[0], st), end }
  if (last === 'listdir' || last === 'scandir' || last === 'readdirsync' || last === 'readdir') return { v: ['*'], end }
  if (last === 'join' || last === 'catfile' || last === 'catdir' || ((last === 'path' || last === 'resolve' || last === 'purepath') && a.list.length > 1)) {
    if (!a.list.length) return { v: unknown(), end }
    let v = arg(0)
    for (let k = 1; k < a.list.length; k++) v = cross(v, arg(k), '/')
    return { v, end }
  }
  if (last === 'dirname') return { v: arg(0).map((x) => x + '/..'), end }
  if (SAME.test(last)) return { v: a.list.length ? arg(0) : ['.'], end }
  return { v: unknown(), end }
}

function suffix(s, r0, st, d) {
  let r = r0
  for (let guard = 0; guard < 12; guard++) {
    const m = /^\s*\.\s*([A-Za-z_]\w*)/.exec(s.mask.slice(r.end, r.end + 60))
    if (!m) return r
    const word = m[1].toLowerCase()
    const j = r.end + m[0].length
    if (s.mask[j] !== '(') {
      if (word === 'parent') r = { v: r.v.map((x) => x + '/..'), end: j }
      else if (word === 'path' || word === 'pathname' || word === 'href') r = { v: r.v, end: j }
      else return { v: unknown(), end: j }
      continue
    }
    const a = argsOf(s, j)
    if (/^(unlink|rmdir|write_text|write_bytes|open|rename|replace|touch)$/.test(word)) return r
    if (KEEP.test(word)) r = { v: r.v, end: a.end + 1 }
    else if (word === 'glob' || word === 'rglob' || word === 'joinpath' || word === 'with_name') {
      let v = word === 'with_name' ? r.v.map((x) => x + '/..') : r.v
      for (const x of a.list) v = cross(v, value(s, x[0], st, d + 1).v, '/')
      r = { v, end: a.end + 1 }
    } else if (word === 'iterdir') r = { v: cross(r.v, ['*'], '/'), end: a.end + 1 }
    else if (word === 'split') r = { v: r.v.flatMap((x) => x.split(/\s+/)).filter(Boolean), end: a.end + 1 }
    else return { v: unknown(), end: a.end + 1 }
  }
  return r
}

export const isHole = (t) => t.indexOf(HOLE) >= 0
