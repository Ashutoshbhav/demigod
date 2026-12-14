// Small text scanners shared by the shell reader and the script reader.
// Plain JavaScript only: no imports, no Node APIs, nothing is ever run.

// A limit on how much reading one command may cost, counted roughly in
// characters. Past it the guard stops and answers danger instead of stalling.
export const TOO_LONG = 'too long'
let left = 0
export const allow = (n) => {
  left = n
}
export function spend(n) {
  left -= n
  if (left < 0) throw TOO_LONG
}

export const isLetter = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')
export const isDigit = (c) => c >= '0' && c <= '9'
export const isWordChar = (c) => isLetter(c) || isDigit(c) || c === '_'

// s[i] is the opening quote. Returns the index just after the closing quote.
// mode: 'sh' (backslash escapes inside double quotes), 'ps' (backtick escapes,
// doubled quotes), 'cmd' (no escapes).
export function skipQuote(s, i, mode) {
  const q = s[i]
  const n = s.length
  let j = i + 1
  while (j < n) {
    const c = s[j]
    if (c === q) {
      if (mode === 'ps' && s[j + 1] === q) {
        j += 2
        continue
      }
      return j + 1
    }
    if (q === '"' && ((mode === 'sh' && c === '\\') || (mode === 'ps' && c === '`'))) j++
    j++
  }
  return n
}

// s[i] is an opening bracket. Returns the index of its partner, or the length
// of the text when it is never closed. Quoted text is skipped.
export function matchClose(s, i, mode) {
  const open = s[i]
  const close = open === '(' ? ')' : open === '{' ? '}' : ']'
  const n = s.length
  let depth = 0
  let j = i
  while (j < n) {
    const c = s[j]
    if (c === "'" || c === '"') {
      if (mode === 'ps' && s[j - 1] === '@' && /[\r\n]/.test(s[j + 1] || '')) {
        const k = s.indexOf('\n' + c + '@', j)
        j = k < 0 ? n : k + 3
      } else if (mode === 'cmd' && c === "'") {
        j++
      } else {
        j = skipQuote(s, j, mode)
      }
      continue
    }
    if ((mode === 'sh' && c === '\\') || (mode === 'ps' && c === '`')) {
      j += 2
      continue
    }
    if (c === '#' && mode === 'ps' && /[\s;({]/.test(s[j - 1] || ' ')) {
      const k = s.indexOf('\n', j)
      j = k < 0 ? n : k
      continue
    }
    if (c === open) depth++
    else if (c === close) {
      depth--
      if (depth === 0) return j
    }
    j++
  }
  return n
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

// Base64 to a list of byte values, or null when the text is not base64.
export function base64Bytes(text) {
  const t = text.replace(/[\s=]+/g, '').replace(/-/g, '+').replace(/_/g, '/')
  const out = []
  let acc = 0
  let bits = 0
  for (let i = 0; i < t.length; i++) {
    const v = B64.indexOf(t[i])
    if (v < 0) return null
    acc = ((acc << 6) | v) & 0xffffff
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out.push((acc >> bits) & 255)
    }
  }
  return out
}

// Decode the UTF-16 form that PowerShell -EncodedCommand uses.
export function decodeUtf16(b64) {
  const b = base64Bytes(b64)
  if (!b || b.length < 2) return null
  let out = ''
  for (let i = 0; i + 1 < b.length; i += 2) out += String.fromCharCode(b[i] | (b[i + 1] << 8))
  return out
}

// Decode plain one-byte text, for "echo ... | base64 -d | bash".
export function decodeAscii(b64) {
  const b = base64Bytes(b64)
  if (!b || !b.length) return null
  let out = ''
  for (let i = 0; i < b.length; i++) out += String.fromCharCode(b[i])
  return out
}

// The escapes that bash allows in $'...' and printf, and scripts in strings.
export function unescape(t) {
  if (t.indexOf('\\') < 0) return t
  return t.replace(/\\(x[0-9a-fA-F]{1,2}|u[0-9a-fA-F]{4}|[0-7]{1,3}|[\s\S])/g, (m, e) => {
    if ((e[0] === 'x' || e[0] === 'u') && e.length > 1) return String.fromCharCode(parseInt(e.slice(1), 16))
    if (e[0] >= '0' && e[0] <= '7') return String.fromCharCode(parseInt(e, 8) & 255)
    const k = 'ntrabfve'.indexOf(e)
    if (k >= 0) return '\n\t\r\x07\b\f\v\x1b'[k]
    return e
  })
}
