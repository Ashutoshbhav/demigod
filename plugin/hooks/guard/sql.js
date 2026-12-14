// Reads the text handed to a database client. One pass, so long text stays fast.
import { CAUTION, DANGER, add } from './rank.js'

// Blank out quoted values and comments, and squeeze runs of spaces.
function plain(s) {
  const n = s.length
  let out = ''
  let i = 0
  let quotes = true
  let notes = true
  while (i < n) {
    const c = s[i]
    if (c === "'" && quotes) {
      let j = i + 1
      while (j < n && (s[j] !== "'" || s[j + 1] === "'")) j += s[j] === '\\' || s[j] === "'" ? 2 : 1
      if (j < n) {
        out += "''"
        i = j + 1
        continue
      }
      quotes = false
    }
    if (c === '/' && s[i + 1] === '*' && notes) {
      const k = s.indexOf('*/', i + 2)
      if (k >= 0) {
        out += ' '
        i = k + 2
        continue
      }
      notes = false
    }
    if (c === '-' && s[i + 1] === '-' && (i === 0 ? /\s/.test(s[2] || 'x') : /\s/.test(s[i + 2] || ' '))) {
      const k = s.indexOf('\n', i)
      i = k < 0 ? n : k
      continue
    }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') {
      let j = i
      let line = false
      while (j < n && /\s/.test(s[j])) line = s[j++] === '\n' || line
      out += line ? '\n' : ' '
      i = j
      continue
    }
    out += c
    i++
  }
  return out
}

const DROP = /\b(drop\s(?:database|schema|table|tablespace|keyspace|collection|owned)\b(?:\sif\sexists)?\s?[\w."`[\]\\-]*|truncate\s(?:table\s)?(?:only\s)?["`[\\]?[a-z_][\w."`[\]]*(?!\s?\())/i
const MONGO = /\bdropDatabase\s?\(|\.drop\s?\(\s?\)|\b(?:deleteMany|remove|updateMany)\s?\(\s?\{\s?\}|(?:^|\n)\s?flush(?:all|db)\b/i
const CHANGE = /\b(?:delete\sfrom\s(?:only\s)?[^\s;(),]+|update\s(?:only\s|low_priority\s|ignore\s)*[^\s;(),]+\s(?:as\s)?(?:[a-z_]\w*\s)?set\b)/gi
const ALWAYS = /^\s?\(?\s?(?:true|1|(\d+|''|"")\s?=\s?\1)\s?\)?\s?(?:returning\b.*)?$/i

// What limits a DELETE or UPDATE that ends at this point? Looks only at its own
// level, not inside brackets. Returns 'where', 'limit', 'join' or ''.
function limitOf(s, from) {
  let depth = 0
  for (let i = from; i < s.length; i++) {
    const c = s[i]
    if (c === '(') depth++
    else if (c === ')') {
      if (--depth < 0) return ''
    } else if (depth === 0 && (c === 'w' || c === 'W' || c === 'l' || c === 'L' || c === 'j' || c === 'J') && !/\w/.test(s[i - 1])) {
      const word = /^(where|limit|join)\b/i.exec(s.slice(i, i + 6))
      if (!word) continue
      const kind = word[1].toLowerCase()
      return kind === 'where' && ALWAYS.test(s.slice(i + 5, i + 80)) ? '' : kind
    }
  }
  return ''
}

export function sqlText(text, st) {
  if (st.g.done || !/drop|truncate|delete|update|remove|flush/i.test(text)) return
  const t = plain(text)
  const m = DROP.exec(t)
  if (m) return add(st, DANGER, 'sql-drop', 'This deletes a database, a table or every row in it', m[1])
  if (MONGO.test(t)) return add(st, DANGER, 'sql-drop', 'This deletes or changes a whole database or collection', t.trim())
  for (const part of t.split(';')) {
    // Notes after # and -- are not a WHERE, and neither is a quoted name.
    const s = part.replace(/(--|\s#)[^\n]*/g, ' ').replace(/"[^"]*"/g, '""')
    if (/^\s*explain\s(?!.*\banaly[sz]e\b)/i.test(s.slice(0, 200))) continue
    CHANGE.lastIndex = 0
    for (let x = CHANGE.exec(s); x; x = CHANGE.exec(s)) {
      const by = limitOf(s, CHANGE.lastIndex)
      if (by === 'where') continue
      if (by) add(st, CAUTION, 'sql-change-many', 'This changes or deletes many rows in a table', x[0])
      else return add(st, DANGER, 'sql-change-all', /^delete/i.test(x[0]) ? 'This deletes every row in a table' : 'This changes every row in a table', x[0])
    }
  }
}

export const SQL_TOOLS = new Set(['psql', 'mysql', 'mariadb', 'sqlite3', 'sqlite', 'sqlcmd', 'cockroach', 'clickhouse-client',
  'clickhouse', 'duckdb', 'bq', 'snowsql', 'usql', 'pgcli', 'mycli', 'litecli', 'osql', 'isql', 'sqlplus', 'turso', 'wrangler',
  'heroku', 'mongosh', 'mongo', 'redis-cli', 'supabase', 'invoke-sqlcmd', 'cqlsh'])

export function sqlRule(name, args, st, texts) {
  const t = args.map((w) => w.t)
  if (t.some((x) => x === ':memory:')) return
  if (name === 'redis-cli') sqlText(t.filter((x) => /^flush/i.test(x)).join(' '), st)
  // mysql -e"DROP ..." arrives as one word that starts with -e.
  for (const x of t) sqlText(/^-[a-zA-Z][a-zA-Z]/.test(x) ? x.slice(2) : x, st)
  for (const x of texts) if (x) sqlText(x, st)
}
