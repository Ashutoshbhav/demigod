// Work out simple PowerShell values: 'a','b'  (Join-Path $env:TEMP 'x')  @('a','b')
import { lex } from './lex.js'
import { FRESH } from './paths.js'
import { matchClose } from './scan.js'
import { expandText, val } from './expand.js'
import { targetsOfText } from './rank.js'

const HOLE = { l: [''], h: true }
const FOLDERS = { userprofile: '', desktop: '/Desktop', desktopdirectory: '/Desktop', mydocuments: '/Documents', personal: '/Documents',
  localapplicationdata: '/AppData/Local', applicationdata: '/AppData/Roaming', mypictures: '/Pictures' }

const merge = (list) => ({ l: list.flatMap((v) => v.l).slice(0, 40), h: list.some((v) => v.h) })

function joinPaths(list) {
  let out = val('')
  list.forEach((v, i) => {
    const l = []
    for (const a of out.l) for (const b of v.l) if (l.length < 40) l.push(i ? a.replace(/[\\/]+$/, '') + '/' + b.replace(/^[\\/]+/, '') : b)
    out = { l, h: out.h || v.h }
  })
  return out
}

// Split on commas that are not inside brackets.
function commas(t) {
  if (t.indexOf(',') < 0) return [t]
  const out = []
  let from = 0
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '(' || t[i] === '{') i = Math.min(matchClose(t, i, 'ps'), t.length)
    else if (t[i] === ',') {
      out.push(t.slice(from, i))
      from = i + 1
    }
  }
  out.push(t.slice(from))
  return out.filter((x) => x.trim() !== '')
}

// Value of one word's text.
function textValue(t, st, depth) {
  if (depth > 6) return HOLE
  if (t[0] === '(' || t.startsWith('@(') || t.startsWith('$(')) {
    const a = t.indexOf('(')
    const k = matchClose(t, a, 'ps')
    const tail = t.slice(k + 1)
    const v = commandValue(t.slice(a + 1, k), st, depth + 1)
    if (tail === '' || /^\.(fullname|path|providerpath|tostring\(\))$/i.test(tail)) return v
    if (/^[\\/]/.test(tail)) return joinPaths([v, expandText(tail, st)])
    return HOLE
  }
  const m = /^\[(?:system\.)?(io\.path|environment)\]::(\w+)\(/i.exec(t)
  if (m) {
    const fn = m[2].toLowerCase()
    const inner = t.slice(m[0].length, matchClose(t, m[0].length - 1, 'ps'))
    if (fn === 'gettemppath') return val(st.pl.tmpShow)
    if (fn === 'gettempfilename') return val(st.pl.tmpShow + '/' + FRESH)
    if (fn === 'getrandomfilename') return val('0')
    if (fn === 'combine') return joinPaths(commas(inner).map((x) => commandValue(x, st, depth + 1)))
    if (fn === 'getfolderpath') {
      const f = FOLDERS[inner.replace(/^.*::|["']/g, '').toLowerCase()]
      if (f !== undefined && st.pl.homeShow) return val(st.pl.homeShow + f)
    }
    return HOLE
  }
  return expandText(t, st)
}

// Value of a whole expression or a small known command.
export function commandValue(text, st, depth) {
  const d = depth || 0
  if (d > 6) return HOLE
  const segs = lex(text, 'ps')
  if (segs.length > 1 && segs.every((s) => s.w.length === 1 && s.sep !== '|')) return merge(segs.map((s) => wordsValue(s.w, st, d + 1)))
  if (segs.length !== 1) return HOLE
  return wordsValue(segs[0].w, st, d)
}

const LOOKUPS = new Set(['resolve-path', 'rvpa', 'get-item', 'gi', 'convert-path', 'cvpa'])

export function wordsValue(words, st, depth) {
  const d = depth || 0
  if (!words.length) return HOLE
  const first = words[0]
  const name = first.q0 ? '' : first.t.toLowerCase()
  const rest = words.slice(1).filter((w) => w.q0 || !/^-(path|childpath|literalpath|additionalchildpath|lp)$/i.test(w.t))
  if (name === 'join-path') {
    const list = rest.filter((w) => w.q0 || w.t[0] !== '-')
    return list.length > 1 ? joinPaths(list.map((w) => textValue(w.t, st, d + 1))) : HOLE
  }
  if (LOOKUPS.has(name)) return rest.length ? textValue(rest[0].t, st, d + 1) : HOLE
  if (name === 'get-location' || name === 'gl' || name === 'pwd') return expandText('$PWD', st)
  if (name === 'new-temporaryfile') return val(st.pl.tmpShow + '/' + FRESH)
  if (name === 'new-item' || name === 'ni' || name === 'mkdir' || name === 'md') {
    const op = rest.find((w, i) => (w.q0 || w.t[0] !== '-') && !(rest[i - 1] && /^-(itemtype|type|value|name)$/i.test(rest[i - 1].t)))
    return op ? textValue(op.t, st, d + 1) : HOLE
  }
  if (name === 'split-path' && rest.length) {
    const v = textValue(rest[0].t, st, d + 1)
    return rest.some((w) => /^-leaf/i.test(w.t)) ? HOLE : { l: v.l.map((x) => x + '/..'), h: v.h }
  }
  if (!first.q0 && /^(get-childitem|gci|ls|dir)$/.test(name)) {
    const op = rest.find((w) => w.q0 || w.t[0] !== '-')
    const v = op ? textValue(op.t, st, d + 1) : val('.')
    return { l: v.l.map((x) => x.replace(/[\\/]+$/, '') + '/*'), h: v.h }
  }
  // A list: 'a', 'b'  or one word.
  const out = []
  for (let i = 0; i < words.length; i++) {
    if (i > 0 && !words[i - 1].t.endsWith(',') && words[i].t[0] !== ',') return HOLE
    for (const c of commas(words[i].t)) out.push(textValue(c, st, d + 1))
  }
  return out.length ? merge(out) : HOLE
}

export function psTargets(w, st) {
  const out = []
  for (const c of commas(w.t)) {
    if (/^(\(|@\(|\$\(|\[)/.test(c)) {
      const v = textValue(c, st, 0)
      for (const x of v.l) {
        for (const t of targetsOfText(x.replace(/\$/g, ''), st)) {
          if (v.h) {
            t.hole = true
            t.raw = c
          }
          out.push(t)
        }
      }
    } else out.push(...targetsOfText(c, st))
  }
  return out
}
