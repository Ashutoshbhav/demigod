// Find the real command in a list of words: skip FOO=bar, if/then/do, sudo,
// env, timeout, npx and similar prefixes.

const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'elseif', 'fi', 'do', 'done', 'while', 'until', '!', '{', '}',
  'time', 'coproc', 'esac', 'try', 'catch', 'finally', 'begin', 'process', 'end', 'return'])

// Prefix commands. v: options that take a value. pos: plain words to skip.
const WRAP = {
  sudo: { v: '-u -g -h -p -C -U -T -D -R -r -t --user --group --host --prompt --chdir' },
  doas: { v: '-u -C' }, env: { v: '-u -C --unset --chdir', assign: true },
  command: { v: '' }, builtin: { v: '' }, exec: { v: '-a' }, nohup: { v: '' }, setsid: { v: '' },
  nice: { v: '-n --adjustment' }, ionice: { v: '-c -n -p -t' }, timeout: { v: '-s -k --signal --kill-after', pos: 1 },
  stdbuf: { v: '-i -o -e' }, flock: { v: '-w -E --timeout', pos: 1 }, chroot: { v: '', pos: 1 }, taskset: { v: '', pos: 1 },
  strace: { v: '-e -o -p -s' }, watch: { v: '-n --interval' }, 'xvfb-run': { v: '-s -n -e' }, gosu: { v: '', pos: 1 },
  'su-exec': { v: '', pos: 1 }, busybox: { v: '' }, toybox: { v: '' }, winpty: { v: '' }, caffeinate: { v: '-t -w' },
  unbuffer: { v: '' }, chronic: { v: '' }, call: { v: '' }, gtime: { v: '-f -o' }, runuser: { v: '-u -g' },
  npx: { v: '-p --package' }, bunx: { v: '' }, catchsegv: { v: '' }, nocorrect: { v: '' }, noglob: { v: '' },
  dotenv: { v: '-e -f' }, setpriv: { v: '' }, unshare: { v: '' }, 'cross-env': { v: '', assign: true },
}
// Two-word prefixes such as "uv run" and "pnpm exec".
const RUN = {
  npm: ['exec', 'x'], pnpm: ['exec', 'dlx'], yarn: ['exec', 'dlx'], bun: ['x'], poetry: ['run'], pipenv: ['run'],
  uv: ['run'], pdm: ['run'], hatch: ['run'], rye: ['run'], conda: ['run'], mamba: ['run'], micromamba: ['run'],
  bundle: ['exec'], mise: ['exec', 'x'], doppler: ['run'], op: ['run'], uvx: [],
}
const RUN_V = new Set(['--with', '-p', '--python', '--project', '--directory', '--extra', '--group', '-n', '--name',
  '--prefix', '--package', '--env-file', '-C', '--filter', '-w', '--workspace'])

export function isAssign(t) {
  return /^[A-Za-z_]\w*(\[[^\]]*\])?\+?=/.test(t)
}

// rm, /bin/rm, RM.EXE and C:\bin\rm.exe are all "rm".
export function normName(t) {
  let x = t.replace(/\\/g, '/')
  const k = x.lastIndexOf('/')
  if (k >= 0 && k < x.length - 1) x = x.slice(k + 1)
  x = x.toLowerCase()
  return x.replace(/^@+/, '').replace(/\.(exe|com|cmd|bat)$/, '')
}

const isFlag = (w) => w.p[0] === '-' && w.p.length > 1

// Returns { name, args, word } or { name: '' } when no command is run.
// word is the raw word the name came from. mode changes a few spellings.
export function head(words, mode) {
  const none = { name: '', args: [], word: null }
  const n = words.length
  let i = 0
  while (i < n) {
    const w = words[i]
    if (w.block !== null) return none
    const plain = mode === 'sh' ? w.p : w.t
    if (mode === 'sh' && isAssign(plain)) {
      i++
      continue
    }
    const low = plain.toLowerCase()
    if (!w.q && KEYWORDS.has(low)) {
      i++
      if (mode === 'cmd' && low === 'if') {
        // if [not] exist X command   /   if a==b command
        while (i < n && /^(\/i|not)$/i.test(words[i].t)) i++
        i += /^(exist|defined|errorlevel)$/i.test((words[i] || { t: '' }).t) ? 2 : 1
      }
      continue
    }
    if (mode === 'ps' && !w.q && (low === '.' || low === '&')) {
      i++
      continue
    }
    const name = normName(plain)
    const sub = words[i + 1] ? words[i + 1].p.toLowerCase() : ''
    const wrap = Object.prototype.hasOwnProperty.call(WRAP, name) ? WRAP[name] : null
    if (wrap) {
      if (name === 'command' && /^-[vV]$/.test(sub)) return none
      const takes = wrap.v.split(' ')
      let j = i + 1
      let pos = wrap.pos || 0
      while (j < n) {
        const a = words[j]
        if (isFlag(a)) {
          if (name === 'env' && /^(-S|--split-string)/.test(a.p)) return { name: 'sh-text', args: words.slice(j + (a.p === '-S' ? 1 : 0)), word: w }
          if ((name === 'npx' || name === 'watch' || name === 'flock') && (a.p === '-c' || a.p === '--call')) return { name: 'sh-text', args: words.slice(j + 1), word: w }
          j += takes.includes(a.p) ? 2 : 1
        } else if ((wrap.assign || name === 'sudo') && isAssign(a.p)) j++
        else if (pos > 0) {
          pos--
          j++
          if (name === 'flock' && words[j] && words[j].p === '-c') return { name: 'sh-text', args: words.slice(j + 1), word: w }
        } else break
      }
      if (j >= n) return none
      if (name === 'watch' && j === n - 1) return { name: 'sh-text', args: words.slice(j), word: w }
      i = j
      continue
    }
    const run = Object.prototype.hasOwnProperty.call(RUN, name) ? RUN[name] : null
    if (run && run.includes(sub)) {
      let j = i + 2
      while (j < n && isFlag(words[j])) j += RUN_V.has(words[j].p) ? 2 : 1
      if (j >= n) return none
      i = j
      continue
    }
    return { name, args: words.slice(i + 1), word: w }
  }
  return none
}

// Options as the program sees them, up to a bare "--".
export function splitArgs(args) {
  const flags = []
  const ops = []
  let end = false
  for (const w of args) {
    if (!end && w.p === '--') end = true
    else if (!end && isFlag(w)) flags.push(w.p)
    else ops.push(w)
  }
  return { flags, ops }
}

// Does any short option group such as -xdf hold this letter?
export function shortHas(flags, letter) {
  return flags.some((f) => f[1] !== '-' && f.indexOf(letter) > 0)
}

// Long options can be shortened by the user: --har means --hard.
export function longHas(flags, name, min) {
  return flags.some((f) => {
    const x = f.split('=')[0].toLowerCase()
    return x.startsWith('--') && x.length >= (min || 4) && name.startsWith(x)
  })
}
