// Scripts given on the command line: python -c, node -e, perl -e, heredocs.
// Looks for delete calls, shell calls and key files. Nothing is run.
import { DANGER, add, deleteTargets, emptied, overwrite, targetsOfText, zoneOf } from './rank.js'
import { isPrivateKey } from './paths.js'
import { HOLE, argsOf, isHole, maskCode, openOf, value } from './scriptval.js'
import { spend } from './scan.js'
import { moveRule } from './delete.js'
import { child, runText } from './engine.js'

const FOLDER = 'rmtree|remove_tree|rm_rf|rm_r|remove_dir|remove_entry_secure|removeSync|emptyDirSync|emptyDir|rimraf|rimrafSync|deltree|deleteSync'
const MAYBE = 'rmSync|rmdirSync|rmdir|rm|unlink|unlinkSync|remove|removedirs|delete|unlink_file|truncate|truncateSync'
const SHELL = 'system|popen|run|call|check_call|check_output|Popen|getoutput|getstatusoutput|exec|execSync|execFile|execFileSync|spawn|spawnSync|shell_exec|passthru|execute|execa|execaSync|execaCommand|execaCommandSync|execvp|execv|execlp'
const FILE = 'open|writeFileSync|writeFile|appendFileSync|move|rename|renameSync|replace|copy|copy2|copyfile|copyFileSync|cpSync|write_text|write_bytes|file_put_contents'
const CALL = new RegExp(`(^|[^\\w$])([)\\]]?\\.?(?:[\\w$]+(?:\\.|::|->)){0,8})(${FOLDER}|${MAYBE}|${SHELL}|${FILE})(\\s*\\(|\\s+(?=['"$\\[\\\\]|glob\\b|Dir\\b|File\\b))`, 'g')
const isFolder = new RegExp(`^(${FOLDER})$`)
const isMaybe = new RegExp(`^(${MAYBE})$`)
const isShell = new RegExp(`^(${SHELL})$`)

// Names that only ever belong to Node's file module.
const FS_ONLY = /^(rmSync|rmdirSync|unlinkSync|removeSync|emptyDirSync)$/
const REAL = new RegExp(`^(${FOLDER}|${MAYBE}|${SHELL})$`)
const MODULE = { fs: 'fs.', 'node:fs': 'fs.', 'fs/promises': 'fs.', 'node:fs/promises': 'fs.', 'fs-extra': 'fse.', child_process: 'cp.', 'node:child_process': 'cp.' }

// "import rmtree as r", "{ rmSync: z }", "r = shutil.rmtree", "const f = require('fs')".
// names: new name to real function. mods: new name to real module.
function renames(s) {
  const names = Object.create(null)
  const mods = Object.create(null)
  for (const m of s.mask.matchAll(/\b(\w+)\s+as\s+(\w+)/g)) {
    if (REAL.test(m[1])) names[m[2]] = m[1]
    else if (/^(os|shutil|subprocess)$/.test(m[1])) mods[m[2]] = m[1] + '.'
  }
  for (const m of s.mask.matchAll(/\bfrom\s+(?:os|shutil|subprocess)\s+import\s+([\w, ]{1,200})/g)) for (const x of m[1].split(/[,\s]+/)) if (REAL.test(x)) names[x] = x
  if (s.lang === 'node') for (const m of s.mask.matchAll(/[{,]\s*(\w+)\s*:\s*([A-Za-z_$][\w$]*)\s*(?=[,}])/g)) if (REAL.test(m[1])) names[m[2]] = m[1]
  for (const m of s.mask.matchAll(/(?<![\w$])([A-Za-z_$][\w$]*)\s*=\s*(?:require\s*\([^()]{0,40}\)\s*\.|[\w$]+\.)(?:promises\.)?(\w+)\b(?!\s*[(.\w])/g)) if (REAL.test(m[2])) names[m[1]] = m[2]
  for (const [at, l] of s.lits) {
    const mod = MODULE[l.text]
    if (!mod) continue
    const before = s.mask.slice(Math.max(0, at - 80), at)
    const m = /([A-Za-z_$][\w$]*)\s*=\s*(?:await\s+)?(?:require|import)\s*\(\s*$/.exec(before) || /\bimport\s+(?:\*\s+as\s+)?([A-Za-z_$][\w$]*)\s+from\s*$/.exec(before)
    if (m) mods[m[1]] = mod
    const then = /^\)\s*\.then\s*\(\s*(?:async\s+)?\(?\s*([A-Za-z_$][\w$]*)\s*\)?\s*=>/.exec(s.mask.slice(l.end, l.end + 80))
    if (then) mods[then[1]] = mod
  }
  return { names, mods }
}

// Calls written through a new name, or as fs['rmSync'](x) and getattr(os, 'remove')(x).
function hiddenCalls(s, names) {
  const out = []
  const list = Object.keys(names).slice(0, 20)
  if (list.length) {
    const re = new RegExp('(^|[^\\w$.])(' + list.map((x) => x.replace(/\$/g, '\\$')).join('|') + ')\\s*\\(', 'g')
    for (const m of s.mask.matchAll(re)) out.push({ pre: 'os.', name: names[m[2]], open: m.index + m[0].length - 1, paren: true, at: m.index + m[1].length })
  }
  for (const [at, l] of s.lits) {
    if (!REAL.test(l.text)) continue
    const m = /^\s*[\])]\s*\(/.exec(s.mask.slice(l.end, l.end + 20))
    if (m && (/[\w$)\]]\s*\[\s*$/.test(s.mask.slice(Math.max(0, at - 20), at)) || /\bgetattr\s*\([^()]*,\s*$/.test(s.mask.slice(Math.max(0, at - 60), at)))) out.push({ pre: 'os.', name: l.text, open: l.end + m[0].length - 1, paren: true, at })
  }
  return out
}

const quote = (x) => "'" + x.split(HOLE).join('$UNKNOWN_').replace(/'/g, "'\\''") + "'"
const word = (t) => ({ t, p: t, q: true, q0: true, brace: false, block: null })

// Remember "name = value" and "for name in values" in the order they appear.
const SET = /(^|[\n;{(,:]|\bmy\s|\bconst\s|\blet\s|\bvar\s|\bas\s|\bimport\s)[ \t]*[$@]?([A-Za-z_]\w*)[ \t]*(?::[ \t]*[\w.[\]]+[ \t]*)?=(?![=>~])/g
const LOOP = /\bfor(?:each)?\s*\(?\s*(?:const\s|let\s|var\s|my\s)?\s*[$@]?([A-Za-z_]\w*)\s+(?:in|of)\s/g
const WITH = /\bwith\s+([^\n]*?)\s+as\s+([A-Za-z_]\w*)/g

function findNames(s, st) {
  const found = []
  for (let m = SET.exec(s.mask); m; m = SET.exec(s.mask)) {
    // const path = require('path') is a module, not a value.
    if (!/^\s*(?:await\s+)?(?:require|import)\s*\(/.test(s.mask.slice(SET.lastIndex, SET.lastIndex + 40))) found.push([SET.lastIndex, m[2]])
  }
  for (let m = LOOP.exec(s.mask); m; m = LOOP.exec(s.mask)) found.push([LOOP.lastIndex, m[1]])
  for (let m = WITH.exec(s.mask); m; m = WITH.exec(s.mask)) found.push([m.index + 5, m[2]])
  // for folder, names, files in os.walk('x'): folder is x, files can be anything
  for (const m of s.mask.matchAll(/\bfor\s+(\w+)\s*,\s*(\w+)\s*,\s*(\w+)\s+in\s+(?:os\.)?walk\s*\(/g)) {
    s.vars[m[1]] = value(s, m.index + m[0].length, st, 0).v
    s.vars[m[2]] = s.vars[m[3]] = ['*']
  }
  found.sort((a, b) => a[0] - b[0])
  for (const [at, name] of found.slice(0, 2000)) {
    const v = value(s, at, st, 0).v
    // A name set twice can hold either value.
    const old = s.vars[name]
    s.vars[name] = old && old !== v ? [...new Set([...old, ...v])].slice(0, 40) : v
  }
}

const DEF = /\bdef\s+(\w+)\s*\(([^()]{0,200})\)|\bfunction\s+(\w+)\s*\(([^()]{0,200})\)|\b(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s*)?(?:function\s*\w*\s*)?\(([^()]{0,200})\)\s*(?:=>|\{)|\b(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s+)?(\w+)\s*=>/g

// Give function parameters the values their calls pass, and the parameter of
// list.forEach(x => ...) the items of the list. Returns null when none is found.
function bindParams(s, st) {
  const out = Object.create(null)
  let any = false
  const put = (name, v) => {
    out[name] = [...new Set([...(out[name] || []), ...v])].slice(0, 40)
    any = true
  }
  for (const m of [...s.mask.matchAll(DEF)].slice(0, 25)) {
    const name = m[1] || m[3] || m[5] || m[7]
    const params = (m[2] || m[4] || m[6] || m[8] || '').split(',').map((x) => (/^\s*([A-Za-z_$][\w$]*)/.exec(x) || [])[1])
    if (!params[0]) continue
    spend(s.mask.length / 4)
    const re = new RegExp('(^|[^\\w$.])' + name.replace(/\$/g, '\\$') + '\\s*\\(', 'g')
    let n = 0
    for (let c = re.exec(s.mask); c && n < 20; c = re.exec(s.mask)) {
      if (/\b(def|function)\s*$/.test(s.mask.slice(Math.max(0, c.index - 12), c.index + c[1].length))) continue
      n++
      const a = argsOf(s, re.lastIndex - 1)
      params.forEach((p, k) => p && a.list[k] && put(p, value(s, a.list[k][0], st, 0).v))
    }
  }
  for (const m of s.mask.matchAll(/((?<![\w$])[\w$]+|\])\s*\.(?:forEach|map)\s*\(\s*(?:async\s*)?\(?\s*([A-Za-z_$][\w$]*)/g)) {
    const at = m[1] === ']' ? openOf(s, m.index) : -1
    const v = at >= 0 ? value({ ...s, mask: s.mask.slice(0, m.index + 1) + ' '.repeat(s.mask.length - m.index - 1) }, at, st, 0).v : s.vars[m[1]]
    if (v) put(m[2], v)
  }
  return any ? out : null
}

export function scriptText(code, lang, st) {
  if (!code || st.g.done) return
  const s = maskCode(code, lang)
  const low = code.toLowerCase()
  if (/\b(exec|eval)\s*\(/.test(s.mask)) {
    if (/urlopen|requests\.get|fetch\s*\(|httpx\.get/.test(low) && /\b(exec|eval)\s*\([^\n]{0,400}?(urlopen|requests|fetch|httpx)/.test(s.mask)) {
      return add(st, DANGER, 'download-run', 'This downloads a script from the internet and runs it unseen', '')
    }
    if (/\b(exec|eval)\s*\([^\n]{0,400}?(b64decode|atob|frombase64|'base64'|decompress)/.test(s.mask)) return add(st, DANGER, 'hidden-command', 'This runs commands that the guard cannot see', '')
  }
  findNames(s, st)
  secrets(s, st)
  const { names, mods } = renames(s)
  CALL.lastIndex = 0
  const calls = hiddenCalls(s, names)
  for (let m = CALL.exec(s.mask); m; m = CALL.exec(s.mask)) {
    const mod = mods[m[2].slice(0, -1)]
    calls.push({ pre: mod || m[2], name: m[3], open: CALL.lastIndex - 1, paren: m[4].endsWith('('), at: m.index + m[1].length })
    CALL.lastIndex = m.index + m[1].length + m[2].length + m[3].length
  }
  // require('rimraf')('x') and require('rimraf').sync('x')
  for (const l of s.lits) {
    if (!/^(rimraf|del)$/.test(l[1].text)) continue
    const m = /^\)\s*(\.\s*\w+\s*)?\(/.exec(s.mask.slice(l[1].end, l[1].end + 40))
    if (m) deleteTargets(targets(value(s, argsOf(s, l[1].end + m[0].length - 1).list[0][0], st, 0).v, st), true, st)
  }
  if (calls.some((c) => isFolder.test(c.name) || isMaybe.test(c.name))) {
    const bound = bindParams(s, st)
    if (bound) {
      s.vars = bound
      findNames(s, st)
    }
  }
  for (const c of calls) {
    if (st.g.done) return
    if (--st.g.left < 0) return add(st, DANGER, 'too-long', 'This command has too many parts for the guard to read', '')
    oneCall(c, s, st)
  }
  if (lang === 'perl' || lang === 'ruby' || lang === 'php') {
    for (const l of s.lits.values()) if (l.tick) runText(l.text, child(st, 'sh'))
    for (const m of code.matchAll(/(?:qx|%x)\s*([{(\[|\/])([^\n]*?)[})\]|\/]/g)) runText(m[2], child(st, 'sh'))
  }
}

function targets(vals, st) {
  return vals.flatMap((t) => {
    const hole = isHole(t)
    const clean = t.split(HOLE).join('')
    const list = targetsOfText(clean, st)
    if (hole) {
      for (const x of list) {
        x.hole = true
        x.raw = clean || 'a name built by the script'
      }
    }
    return list
  })
}

function oneCall(c, s, st) {
  const { name, pre } = c
  const a = c.paren ? argsOf(s, c.open) : { list: [[c.open + 1, s.mask.length]], end: Math.min(s.mask.length, c.open + 400) }
  const argText = s.mask.slice(c.open, a.end)
  const arg = (k) => (a.list[k] ? value(s, a.list[k][0], st, 0).v : [HOLE])
  // Path('x').unlink() and p.unlink(): the path is in front of the dot.
  const front = () => {
    const id = pre.replace(/(\.|::|->)$/, '').replace(/^\$/, '')
    if (s.vars[id]) return s.vars[id]
    const line = s.mask.lastIndexOf('\n', c.at) + 1
    const p = /(?:pathlib\.)?Path\s*[.(][^;\n]*$/.exec(s.mask.slice(line, c.at + pre.length - 1))
    return p ? value(s, line + p.index, st, 0).v : [HOLE]
  }
  if (isFolder.test(name)) return deleteTargets(targets(arg(0), st), true, st)
  if (isMaybe.test(name)) {
    if (/^(truncate|truncateSync)$/.test(name)) {
      if (/(^|\.)(os|fs|fsp|promises)\.$/.test(pre) || pre === ').') for (const t of targets(arg(0), st)) emptied(t, st)
      return
    }
    const method = c.paren && !a.list.length
    const fileLike = (FS_ONLY.test(name) && s.lang === 'node') || /(^|\.|::)(os|fs|fsp|fse|fsExtra|promises|Dir|File|FileUtils|Deno|Bun)(\.|::)$/.test(pre) || pre === '' || pre === '\\' || (pre[0] === ')' && s.lang === 'node')
    if (method ? !/^(unlink|rmdir|delete)$/.test(name) : !fileLike) {
      if (!(name === 'unlink' && /missing_ok/.test(argText))) return
    } else if (pre === '' && /^(remove|delete|run)$/.test(name)) return
    const rec = /recursive\s*(:|=>?|=)\s*(true|!0|TRUE)/i.test(argText) || /fse\.$|fsExtra\.$/.test(pre)
    return deleteTargets(targets(method || /missing_ok/.test(argText) ? front() : arg(0), st), rec, st, true)
  }
  if (isShell.test(name)) return shellCall(c, s, a, arg, st)
  if (/^(move|rename|renameSync|replace)$/.test(name)) {
    if (!/(shutil|os|fs|fsp|FileUtils|File)(\.|::)$/.test(pre) || a.list.length < 2) return
    for (const x of arg(0)) if (!isHole(x)) for (const y of arg(1)) moveRule([word(x)], word(y.split(HOLE).join('x')), st)
    for (const t of targets(arg(1), st)) if (!t.hole) overwrite(t, false, st)
    return
  }
  if (/^(copy|copy2|copyfile|copyFileSync|cpSync)$/.test(name)) {
    for (const t of targets(arg(1), st)) if (!t.hole && a.list.length > 1) overwrite(t, false, st)
    return
  }
  if (name === 'open') {
    const mode = a.list.slice(1).map((x) => s.lits.get(x[0] + (/^\s*(mode\s*=\s*)?/.exec(s.mask.slice(x[0], x[1]))[0].length))).find(Boolean)
    if (!mode || !/^[rwaxb+t>]+$/.test(mode.text) || !/[wa>x]/.test(mode.text)) return
    const empty = /^\)\s*\.close\(\)/.test(s.mask.slice(a.end, a.end + 20))
    for (const t of targets(mode.text.includes('>') ? arg(2) : /Path\s*\(/.test(pre) ? front() : arg(0), st)) {
      if (!t.hole) overwrite(t, mode.text.includes('a') || mode.text === '>>', st)
      if (empty && !mode.text.includes('a')) emptied(t, st)
    }
    return
  }
  if (/^(writeFileSync|writeFile|appendFileSync|file_put_contents)$/.test(name)) {
    const none = a.list[1] && s.lits.has(a.list[1][0] + /^\s*/.exec(s.mask.slice(a.list[1][0], a.list[1][1]))[0].length) && arg(1)[0] === ''
    for (const t of targets(arg(0), st)) {
      if (!t.hole) overwrite(t, name === 'appendFileSync', st)
      if (none && name !== 'appendFileSync') emptied(t, st)
    }
  } else if (/^write_(text|bytes)$/.test(name)) {
    const none = a.list[0] && arg(0)[0] === '' && arg(0).length === 1
    for (const t of targets(front(), st)) {
      if (!t.hole) overwrite(t, false, st)
      if (none) emptied(t, st)
    }
  }
}

const LAUNCH = /(^|\.|::|\\)(os|subprocess|sp|child_process|cp|Deno|Bun|io|Kernel|IO|Open3|commands|require)(\.|::)$/

function shellCall(c, s, a, arg, st) {
  // re.exec(...), db.execute(...) and app.run(...) are not shells.
  if (c.pre !== '' && !LAUNCH.test(c.pre) && !/^[)\]]\.$/.test(c.pre)) return
  if (c.pre === '' && s.lang === 'py' && !/^(Popen|check_call|check_output|run|call|system|getoutput)$/.test(c.name)) return
  if (!a.list.length) return
  const first = a.list[0][0]
  const at = first + /^\s*/.exec(s.mask.slice(first, first + 50))[0].length
  const parts = []
  let list = false
  a.list.slice(0, 12).forEach((x, k) => {
    const head = s.mask.slice(x[0], x[1]).trim()
    if (/^[A-Za-z_]\w*\s*=(?!=)/.test(head) || head[0] === '{' || /=>|\bfunction\b/.test(head)) return
    if (head[0] === '[' || /\.split\s*\($/.test(head.slice(0, -1)) || (k === 0 && /^[A-Za-z_]\w*$/.test(head) && s.vars[head] && s.vars[head].length > 1)) list = true
    parts.push(value(s, x[0], st, 0).v)
  })
  if (!parts.length) return
  if (list || parts.length > 1) {
    const words = parts.flat()
    runText(words.map((w, k) => (k === 0 && /^[\w./\\:-]+$/.test(w) ? w : /^-[\w-]*$/.test(w) ? w : quote(w))).join(' '), child(st, 'sh'))
    return
  }
  if (at >= 0) for (const t of parts[0]) runText(t.split(HOLE).join('$UNKNOWN_'), child(st, 'sh'))
}

// A key file named in a script that opens files is treated as read.
function secrets(s, st) {
  if (!/\bopen\s*\(|read_?text|read_bytes|readfile|File\.read|\bcat\b/i.test(s.mask)) return
  for (const [at, l] of s.lits) {
    // In a long script the name must sit close to the call that reads it.
    if (s.mask.length > 3000 && !/\bopen\s*\(|read|\bcat\b|\bPath\s*\(/i.test(s.mask.slice(Math.max(0, at - 160), at))) continue
    if (l.text.length > 300 || !/[\\/.]/.test(l.text) || /\s{2}|\n/.test(l.text)) continue
    for (const t of targetsOfText(l.text, st)) {
      if (t.p && !t.hole && zoneOf(t.p, st) === 'secret' && isPrivateKey(t.p, st.pl)) add(st, DANGER, 'read-secret', 'This reads or copies a file that holds passwords or sign-in keys', t.show)
    }
  }
}
