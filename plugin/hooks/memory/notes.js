// Plain text helpers for the memory files. No file access here, so they are easy to test.

const pad = (n) => String(n).padStart(2, '0')

export function day(now) {
  return now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate())
}

export function stamp(now) {
  return day(now) + ' ' + pad(now.getHours()) + ':' + pad(now.getMinutes())
}

export function slash(path) {
  return String(path || '').replace(/\\/g, '/').replace(/\/+$/, '')
}

// One folder per project, named after its path. The short number keeps two
// projects with similar paths apart.
export function projectKey(root) {
  const path = slash(root).toLowerCase()
  let hash = 5381
  for (let i = 0; i < path.length; i++) hash = ((hash * 33) ^ path.charCodeAt(i)) >>> 0
  const name = path.split('/').pop().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
  return (name || 'project') + '-' + hash.toString(36)
}

// One note is one line, so a note can never add headings or extra entries.
export function oneLine(text, max = 600) {
  const line = String(text ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim()
  return line.length > max ? line.slice(0, max - 3) + '...' : line
}

const SECRET = [
  /-----BEGIN [A-Z ]*PRIVATE KEY/,
  /\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{30,}/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./,
  /\b(?:password|passwd|passphrase|secret|api[ _-]?key|token)\b\s*(?:is|=|:)\s*\S{6,}/i,
]

export function looksSecret(text) {
  return SECRET.some((pattern) => pattern.test(String(text ?? '')))
}

export function addNote(file, title, note, why, now) {
  const body = file && file.trim() ? file.replace(/\s+$/, '') : '# ' + title + '\n'
  const line = '- ' + day(now) + ': ' + oneLine(note) + (why ? ' (Why: ' + oneLine(why, 300) + ')' : '')
  const said = oneLine(note).toLowerCase()
  const known = body.split('\n').some((l) => {
    const m = /^- \d{4}-\d{2}-\d{2}: (.*)$/.exec(l)
    return m && m[1].replace(/ \(Why: .*\)$/, '').toLowerCase() === said
  })
  return known ? { text: body + '\n', isNew: false } : { text: body + '\n' + line + '\n', isNew: true }
}

export function countNotes(file) {
  return (String(file || '').match(/^- /gm) || []).length
}

const list = (items) => (Array.isArray(items) ? items : items ? [items] : []).map((i) => oneLine(i)).filter(Boolean)

export function writeProgress(p, now) {
  const out = ['status: ' + (p.finished === true || p.finished === 'true' ? 'finished' : 'open'), 'saved: ' + stamp(now), '', 'Goal: ' + oneLine(p.goal, 1000)]
  const part = (title, items) => {
    const lines = list(items)
    if (lines.length) out.push('', title + ':', ...lines.map((l) => '- ' + l))
  }
  part('Done and checked', p.done)
  part('Still to do', p.left)
  part('Decisions', p.decisions)
  part('Files', p.files)
  if (p.next) out.push('', 'Next step: ' + oneLine(p.next, 1000))
  return out.join('\n') + '\n'
}

export function readProgress(file) {
  const text = String(file || '')
  const status = /^status: (open|finished)/m.exec(text)
  if (!status) return null
  const pick = (name) => (new RegExp('^' + name + ': (.*)$', 'm').exec(text) || [, ''])[1]
  return { isOpen: status[1] === 'open', saved: pick('saved'), goal: pick('Goal'), next: pick('Next step'), text }
}

// Keeps the newest notes when a file has grown past what a session should carry.
export function newest(file, max) {
  const text = String(file || '').trim()
  if (text.length <= max) return text
  const cut = text.slice(text.length - max)
  return '(older notes are in the file)\n' + cut.slice(cut.indexOf('\n') + 1)
}
