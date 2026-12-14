// Shell reader. Splits a command line into simple commands without running or
// rewriting anything. Quoted text stays inside one word, so
// echo "rm -rf /" is one echo with one argument, not a delete.
import { isDigit, matchClose, spend, unescape } from './scan.js'

// A word keeps two spellings. t keeps a backslash before an ordinary letter
// (so C:\Users stays readable); p drops it, as bash does (so r\m is rm).
function newWord() {
  return { t: '', p: '', q: false, q0: false, brace: false, block: null }
}

function newSeg(at) {
  return { w: [], redirs: [], subs: [], here: [], sep: '', a: at, b: at }
}

const SPECIAL = new Set([...' \t\r\n\'"$\\`;&|<>#({}@)^'])

// mode: 'sh' for bash and friends, 'ps' for PowerShell, 'cmd' for cmd.exe text.
export function lex(s, mode) {
  const n = s.length
  const sh = mode === 'sh'
  const ps = mode === 'ps'
  const cmd = mode === 'cmd'
  const segs = []
  let seg = newSeg(0)
  let w = null
  let redir = null
  let pend = []
  let i = 0

  const put = (t, p) => {
    if (!w) w = newWord()
    w.t += t
    w.p += p === undefined ? t : p
  }
  const mark = () => {
    if (!w) {
      w = newWord()
      w.q0 = true
    }
    w.q = true
  }
  const endWord = () => {
    if (!w) return
    if (redir !== null) {
      if (redir === '<<' || redir === '<<-') pend.push({ delim: w.p, strip: redir === '<<-', seg })
      seg.redirs.push({ op: redir, w })
      redir = null
    } else seg.w.push(w)
    w = null
  }
  const endSeg = (sep, end, next) => {
    spend(100)
    endWord()
    redir = null
    if (seg.w.length || seg.redirs.length || seg.subs.length || sep === '(' || sep === ')') {
      seg.sep = sep
      seg.b = end
      segs.push(seg)
    }
    seg = newSeg(next)
  }
  const sub = (kind, a, b) => seg.subs.push({ kind, text: s.slice(a, b) })

  // $ at i, inside or outside double quotes.
  const dollar = (inQuote) => {
    const nx = s[i + 1]
    if (nx === '(') {
      if (s[i + 2] === '(' && !ps) {
        const k = s.indexOf('))', i + 3)
        const e = k < 0 ? n : k + 2
        put(s.slice(i, e))
        i = e
        return
      }
      const k = matchClose(s, i + 1, mode)
      sub('cmd', i + 2, k)
      put(s.slice(i, k + 1))
      i = k + 1
    } else if (nx === '{') {
      const k = s.indexOf('}', i + 2)
      const e = k < 0 ? n : k + 1
      if (sh && s.slice(i, e).indexOf('$(') > 0) sub('cmd', s.indexOf('$(', i) + 2, matchClose(s, s.indexOf('$(', i) + 1, mode))
      put(s.slice(i, e))
      i = e
    } else if (sh && !inQuote && nx === "'") {
      let k = i + 2
      while (k < n && s[k] !== "'") k += s[k] === '\\' ? 2 : 1
      mark()
      put(unescape(s.slice(i + 2, k)))
      i = k + 1
    } else if (sh && !inQuote && nx === '"') {
      i++
    } else {
      put('$')
      i++
    }
  }

  const singleQuote = () => {
    mark()
    let j = i + 1
    for (;;) {
      const k = s.indexOf("'", j)
      if (k < 0) {
        put(s.slice(j))
        i = n
        return
      }
      put(s.slice(j, k))
      if (ps && s[k + 1] === "'") {
        put("'")
        j = k + 2
        continue
      }
      i = k + 1
      return
    }
  }

  const doubleQuote = () => {
    mark()
    i++
    while (i < n) {
      let j = i
      while (j < n && s[j] !== '"' && s[j] !== '$' && s[j] !== '`' && s[j] !== '\\') j++
      if (j > i) {
        put(s.slice(i, j))
        i = j
        continue
      }
      const c = s[i]
      const nx = s[i + 1]
      if (c === '"') {
        if (ps && nx === '"') {
          put('"')
          i += 2
          continue
        }
        i++
        return
      }
      if (c === '\\') {
        if (sh && nx !== undefined && '$`"\\\n'.includes(nx)) {
          if (nx !== '\n') put(nx)
          i += 2
        } else if (cmd && nx === '"') {
          put('"')
          i += 2
        } else {
          put('\\')
          i++
        }
      } else if (c === '$' && !cmd) dollar(true)
      else if (c === '`' && ps) {
        put(nx === undefined ? '' : nx)
        i += 2
      } else if (c === '`' && sh) backtick()
      else {
        put(c)
        i++
      }
    }
  }

  const backtick = () => {
    const k = s.indexOf('`', i + 1)
    const e = k < 0 ? n : k
    sub('cmd', i + 1, e)
    put(s.slice(i, e + 1))
    i = e + 1
  }

  const bodies = (from) => {
    let j = from
    for (const h of pend) {
      const start = j
      let stop = n
      while (j < n) {
        const k = s.indexOf('\n', j)
        const e = k < 0 ? n : k
        let line = s.slice(j, e)
        if (line.endsWith('\r')) line = line.slice(0, -1)
        if (h.strip) line = line.replace(/^\t+/, '')
        const at = j
        j = k < 0 ? n : k + 1
        if (line === h.delim) {
          stop = at
          break
        }
      }
      h.seg.here.push(s.slice(start, stop))
    }
    pend = []
    return j
  }

  const redirect = (c) => {
    if (w && !w.q && (/^\d+$/.test(w.p) || (ps && w.p === '*'))) w = null
    else endWord()
    let op = c
    if (c === '<') op = s.startsWith('<<<', i) ? '<<<' : s.startsWith('<<-', i) ? '<<-' : s.startsWith('<<', i) ? '<<' : '<'
    else op = s.startsWith('>>', i) ? '>>' : s.startsWith('>|', i) ? '>|' : s.startsWith('>&', i) ? '>&' : '>'
    if (ps && c === '<') op = '<'
    i += op.length
    if (sh && (op === '<' || op === '>') && s[i] === '(') {
      const k = matchClose(s, i, mode)
      sub('proc', i + 1, k)
      put(op + s.slice(i, k + 1))
      i = k + 1
      return
    }
    if (op === '>&') {
      let j = i
      while (j < n && (isDigit(s[j]) || s[j] === '-')) j++
      if (j > i) {
        i = j
        return
      }
    }
    redir = op
  }

  // PowerShell brackets: (...) and @(...) hold commands, {...} is a block.
  const psOpen = (c) => {
    const at = c === '@' ? i + 1 : i
    const o = s[at]
    if (c === '@' && (o === "'" || o === '"')) {
      const k = s.indexOf('\n' + o + '@', at)
      mark()
      put(s.slice(at + 1, k < 0 ? n : k).replace(/^\r?\n/, '').replace(/\r$/, ''))
      i = k < 0 ? n : k + 3
      return true
    }
    if (o !== '(' && o !== '{') return false
    const k = matchClose(s, at, mode)
    if (o === '{' && c !== '@') {
      endWord()
      w = newWord()
      w.block = s.slice(at + 1, k)
      w.t = w.p = '{}'
      endWord()
    } else {
      sub('group', at + 1, k)
      put(s.slice(i, k + 1))
    }
    i = k + 1
    return true
  }

  while (i < n) {
    const c = s[i]
    if (!SPECIAL.has(c)) {
      let j = i + 1
      while (j < n && !SPECIAL.has(s[j])) j++
      put(s.slice(i, j))
      i = j
      continue
    }
    const nx = s[i + 1]
    if (c === ' ' || c === '\t' || c === '\r') {
      endWord()
      i++
    } else if (c === '\n') {
      endSeg('\n', i, i + 1)
      i++
      if (pend.length) {
        i = bodies(i)
        seg.a = i
      }
    } else if (c === "'" && !cmd) singleQuote()
    else if (c === '"') doubleQuote()
    else if (c === '$' && !cmd) dollar(false)
    else if (c === '\\' && sh) {
      if (nx === '\n') i += 2
      else if (nx === '\r' && s[i + 2] === '\n') i += 3
      else if (nx === undefined) i++
      else {
        // An escaped character is literal: it cannot start a quote or operator.
        if (/[A-Za-z0-9._\\-]/.test(nx)) put('\\' + (nx === '\\' ? '' : nx), nx)
        else put(nx)
        if (w) w.q = true
        i += 2
      }
    } else if (c === '^' && cmd) {
      if (nx === '\r' || nx === '\n') i += nx === '\r' ? 3 : 2
      else {
        put(nx === undefined ? '' : nx)
        i += 2
      }
    } else if (c === '`' && ps) {
      if (nx === '\r' && s[i + 2] === '\n') i += 3
      else if (nx === '\n') i += 2
      else {
        put(nx === undefined ? '' : nx)
        i += 2
      }
    } else if (c === '`' && sh) backtick()
    else if (c === ';' && !cmd) {
      endSeg(';', i, i + 1)
      i++
    } else if (c === '&') {
      if (nx === '&') {
        endSeg('&&', i, i + 2)
        i += 2
      } else if (nx === '>' && sh) {
        endWord()
        redir = s[i + 2] === '>' ? '>>' : '>'
        i += 1 + redir.length
      } else if (ps && !w && !seg.w.length) i++
      else {
        endSeg(cmd ? ';' : '&', i, i + 1)
        i++
      }
    } else if (c === '|') {
      const len = nx === '|' || (nx === '&' && sh) ? 2 : 1
      endSeg(nx === '|' ? '||' : '|', i, i + len)
      i += len
    } else if (ps && c === '<' && nx === '#') {
      const k = s.indexOf('#>', i + 2)
      i = k < 0 ? n : k + 2
    } else if (c === '>' || c === '<') redirect(c)
    else if (c === '#' && !w && !cmd) {
      const k = s.indexOf('\n', i)
      i = k < 0 ? n : k
    } else if (ps && (c === '(' || c === '{' || c === '@') && psOpen(c)) continue
    else if ((sh || cmd) && (c === '(' || c === ')')) {
      endSeg(c, i, i + 1)
      i++
    } else if (ps && c === '}') {
      endSeg(';', i, i + 1)
      i++
    } else {
      put(c)
      if (c === '{' && sh) w.brace = true
      i++
    }
  }
  endSeg('', n, n)
  return segs
}
