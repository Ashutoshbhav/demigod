// What does a command hand to the next one in a pipe?
// { dl: came from the internet, text: exact text or null, roots: files listed
//   or null, rec: the list goes into folders, sel: the list was narrowed,
//   env: printed by a tool that sets up a shell }
import { expandText } from './expand.js'
import { decodeAscii, unescape } from './scan.js'
import { shortHas, splitArgs } from './words.js'
import { listRoots, readFind, wordTargets } from './delete.js'
import { wordsValue } from './psval.js'

export const DOWNLOADERS = new Set(['curl', 'wget', 'iwr', 'irm', 'invoke-webrequest', 'invoke-restmethod', 'aria2c', 'fetch', 'http', 'https', 'lwp-download'])
const ECHO = new Set(['echo', 'printf', 'write-output', 'write', 'write-host', 'print'])
const PASS = new Set(['grep', 'egrep', 'fgrep', 'rg', 'head', 'tail', 'sort', 'uniq', 'sed', 'awk', 'tr', 'cut', 'where-object', 'where', '?',
  'select-object', 'select', 'sort-object', 'cat', 'tee', 'tee-object', 'out-string', 'foreach-object', '%', 'gunzip', 'zcat', 'xz', 'gzip', 'iconv', 'dos2unix', 'nl', 'pv'])
const SETUP = /^(init|env|hook|completions?|shellenv|activate|shell-init|export|alias|gen-completions?|generate-shell-completion)$/i

export const baseName = (t) => t.replace(/\\/g, '/').replace(/^.*\//, '').toLowerCase()

const blank = () => ({ dl: false, text: null, roots: null, rec: false, sel: false, env: false })

export function produce(h, words, seg, prev, st) {
  const out = blank()
  const { name, args } = h
  if (prev) {
    out.dl = prev.dl
    out.env = prev.env
  }
  if (DOWNLOADERS.has(name)) {
    out.dl = true
    noteDownload(args, seg, st)
  } else if (ECHO.has(name)) {
    const list = args.filter((w) => w.p[0] !== '-' || w.q0)
    const t = list.map((w) => (st.mode === 'sh' ? w.p : w.t)).join(' ')
    out.text = name === 'printf' ? unescape(t).replace(/%[sb]/g, ' ') : args.some((w) => w.p === '-e') ? unescape(t) : t
    // Only the first names are worked out. A longer list counts as unknown.
    out.roots = { l: list.slice(0, 500).flatMap((w) => expandText(w.t, st).l), h: list.length > 500 }
  } else if (seg.here.length && (name === 'cat' || name === 'tee')) {
    out.text = seg.here[seg.here.length - 1]
  } else if (name === 'cat' || name === 'type' || name === 'gc' || name === 'get-content') {
    const { ops } = splitArgs(args)
    const here = seg.redirs.find((r) => r.op === '<<<')
    if (here) out.text = here.w.t
    else if (ops.length) {
      const f = st.files[baseName(ops[0].p)]
      if (f !== undefined) out.text = f
    } else if (prev) Object.assign(out, prev)
  } else if (name === 'base64' || name === 'openssl') {
    if (prev && prev.text !== null && args.some((w) => /^(-d|-D|--decode)$/.test(w.p))) {
      const text = expandText(prev.text.trim(), st).l[0]
      out.text = decodeAscii(text)
    }
  } else if (name === 'find') {
    const f = readFind(args)
    out.roots = listRoots(f.roots, f.pattern, st)
    out.sel = f.sel
    out.rec = !f.sel
  } else if (/^(ls|dir|gci|get-childitem|get-item|gi|resolve-path)$/.test(name)) listing(name, args, st, out)
  else if (PASS.has(name) && prev) {
    out.roots = prev.roots
    out.rec = prev.rec
    out.sel = prev.sel
    if (/^(grep|egrep|rg)$/.test(name) && !shortHas(splitArgs(args).flags, 'v')) out.sel = true
    if (name === 'tee' || name === 'tee-object' || name === 'out-string') out.text = prev.text
  } else if (st.mode === 'ps' && words.length && (words[0].q0 || /^[$(@[]/.test(words[0].t))) {
    const v = wordsValue(words, st)
    out.roots = v
    if (!v.h && v.l.length === 1) out.text = v.l[0]
    if (/downloadstring|invoke-webrequest|invoke-restmethod|\birm\b|\biwr\b/i.test(words[0].t)) out.dl = true
  }
  if (!out.env && args.some((w) => SETUP.test(w.p))) out.env = true
  saveFiles(name, args, seg, prev, st, out)
  return out
}

function listing(name, args, st, out) {
  const ops = []
  let pattern = ''
  for (let i = 0; i < args.length; i++) {
    const t = args[i].t
    if (args[i].block !== null) continue
    if (t[0] !== '-' || args[i].q0) {
      ops.push(args[i])
      continue
    }
    const low = t.toLowerCase()
    if (st.mode === 'ps' && /^-(include|filter|exclude|name|erroraction|ea|depth)$/.test(low)) {
      if ((low === '-include' || low === '-filter') && args[i + 1]) {
        pattern = args[i + 1].t
        while (args[i + 1] && args[i + 1].t.endsWith(',')) i++
      }
      if (low !== '-name') i++
    } else if (/^-r/i.test(t) || /^-[a-zA-Z]*R/.test(t)) out.rec = true
    else if (low === '-path' || low === '-literalpath') continue
  }
  const real = pattern && !/^[*.]+$/.test(pattern)
  if (name === 'get-item' || name === 'gi' || name === 'resolve-path') {
    const list = ops.flatMap((w) => wordTargets(w, st))
    out.roots = { l: list.map((t) => t.show || ''), h: list.some((t) => t.unknown || t.hole) }
  } else out.roots = listRoots(ops, real && !pattern.includes(',') ? pattern : '', st)
  if (real) out.sel = true
}

// Remember small files written by this same command line, so that
// "write x.sh, then run x.sh" can be read.
function saveFiles(name, args, seg, prev, st, out) {
  const keep = (t, text) => {
    if (text !== null && text !== undefined) st.files[baseName(t)] = text
  }
  for (const r of seg.redirs) if ((r.op === '>' || r.op === '>|') && out.text !== null) keep(r.w.p, out.text)
  if (name === 'tee' && (out.text !== null || (prev && prev.text))) {
    for (const w of splitArgs(args).ops) keep(w.p, out.text !== null ? out.text : prev.text)
  } else if (/^(set-content|sc|out-file)$/.test(name)) {
    const ops = args.filter((w, i) => w.q0 || (w.t[0] !== '-' && !/^-(encoding|erroraction)$/i.test((args[i - 1] || { t: '' }).t)))
    if (ops[0]) keep(ops[0].t, ops[1] ? ops[1].t : prev ? prev.text : null)
  }
}

function noteDownload(args, seg, st) {
  args.forEach((w, i) => {
    if (i && /^(-o|--output|-outfile|--output-document)$/i.test(args[i - 1].p)) st.saved[baseName(w.t)] = true
    else if (/^https?:/i.test(w.p) && args.some((a) => a.p === '-O' || /^-[a-zA-Z]*O[a-zA-Z]*$/.test(a.p))) st.saved[baseName(w.p)] = true
  })
  for (const r of seg.redirs) if (r.op === '>') st.saved[baseName(r.w.p)] = true
}
