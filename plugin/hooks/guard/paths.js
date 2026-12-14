// Where is a path? Works on text only and never looks at the disk.
import { isLetter } from './scan.js'

// Folders that tools rebuild by themselves. STRICT names are safe to call
// rebuildable anywhere; LOOSE names only inside the project.
export const STRICT = new Set(['node_modules', '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache',
  '.next', '.nuxt', '.turbo', '.parcel-cache', '.tox', '.svelte-kit', '.nyc_output', '.eggs', '.vite'])
export const LOOSE = new Set(['dist', 'build', 'out', 'target', 'coverage', 'htmlcov', '.cache', '.gradle', '.venv',
  'venv', '.output', 'bin', 'obj', 'tmp', 'temp', '.tmp', 'logs', 'storybook-static', '.terraform', '.angular',
  '.expo', 'deriveddata', 'cmake-build-debug', 'cmake-build-release', 'pods'])
const REGEN_EXT = ['.egg-info', '.pyc', '.pyo', '.o', '.obj', '.log', '.tmp', '.class', '.tsbuildinfo', '.gcda', '.gcno']

const UNIX_SYS = new Set(['bin', 'sbin', 'etc', 'lib', 'lib64', 'boot', 'dev', 'proc', 'sys', 'usr', 'system', 'library', 'applications'])
const WIN_SYS = new Set(['windows', 'program files', 'program files (x86)', 'programdata', 'recovery', 'boot',
  'system volume information', '$recycle.bin'])
// Folders that hold many projects or personal files. Being in one of these
// does not make it "the project".
const SHELF = new Set(['documents', 'desktop', 'downloads', 'pictures', 'music', 'videos', 'movies', 'onedrive',
  'dropbox', 'google drive', 'projects', 'code', 'src', 'dev', 'repos', 'work', 'github', 'workspace', 'workspaces', 'library'])
const HOME_CACHE = [['.cache'], ['.npm', '_cacache'], ['library', 'caches'], ['.gradle', 'caches'],
  ['appdata', 'local', 'npm-cache'], ['appdata', 'local', 'pip', 'cache'], ['.cargo', 'registry']]
const SECRET_HOME = [['.ssh'], ['.aws'], ['.gnupg'], ['.kube', 'config'], ['.netrc'], ['_netrc'], ['.git-credentials'],
  ['.npmrc'], ['.pypirc'], ['.pgpass'], ['.docker', 'config.json'], ['.config', 'gcloud'], ['.config', 'gh'],
  ['.azure'], ['.password-store']]
const SECRET_SYS = ['/etc/shadow', '/etc/passwd', '/etc/sudoers', '/etc/ssh']

// Path text to { p: lowercase parts, show: readable text } or null when relative.
// /c/x (Git Bash) and /mnt/c/x (WSL) both become c:/x.
export function absPath(text) {
  let t = text.replace(/\\/g, '/')
  if (t.startsWith('//?/') || t.startsWith('//./')) t = t.slice(4)
  let first
  let rest
  if (t.length >= 2 && t[1] === ':' && isLetter(t[0])) {
    first = t[0].toUpperCase() + ':'
    rest = t.slice(2)
  } else if (/^\/mnt\/[a-zA-Z](\/|$)/.test(t)) {
    first = t[5].toUpperCase() + ':'
    rest = t.slice(6)
  } else if (/^\/[a-zA-Z](\/|$)/.test(t)) {
    first = t[1].toUpperCase() + ':'
    rest = t.slice(2)
  } else if (/^\/\/[^/]+\/[^/]+/.test(t)) {
    first = /^\/\/[^/]+\/[^/]+/.exec(t)[0]
    rest = t.slice(first.length)
  } else if (t[0] === '/') {
    first = ''
    rest = t
  } else return null
  const parts = []
  // On a Mac, /private/tmp and /private/var are the same folders as /tmp and /var.
  if (first === '') rest = rest.replace(/^\/+private(?=\/+(tmp|var|etc)(\/|$))/i, '')
  for (const c of rest.split('/')) {
    if (c === '' || c === '.') continue
    if (c === '..') parts.pop()
    else parts.push(c)
  }
  const show = first + '/' + parts.join('/')
  return { p: [first.toLowerCase() || '/', ...parts.map((x) => x.toLowerCase())], show }
}

export const under = (p, base) => {
  if (!base || p.length < base.length) return false
  for (let i = 0; i < base.length; i++) if (p[i] !== base[i]) return false
  return true
}
export const same = (a, b) => !!a && !!b && a.length === b.length && under(a, b)

function guessHome(cwd) {
  const a = absPath(cwd || '')
  if (a && a.p.length >= 3 && (a.p[1] === 'users' || a.p[1] === 'home')) return a.show.split('/').slice(0, 3).join('/')
  return ''
}

// Facts about the machine, built once per call from what the caller passed.
export function makePlace(ctx) {
  const c = ctx || {}
  const str = (v) => (typeof v === 'string' ? v : '')
  const cwd = str(c.cwd)
  const homeText = str(c.home) || guessHome(cwd)
  const home = absPath(homeText)
  const tmp = absPath(str(c.tmp))
  let temps = [['/', 'tmp'], ['/', 'var', 'tmp']]
  if (tmp && tmp.p.length > 1) temps.push(tmp.p)
  if (home) temps.push([...home.p, 'appdata', 'local', 'temp'])
  const given = absPath(str(c.root))
  let root = given || absPath(cwd)
  // Home, a drive, anything above home, or a shelf of many projects is not a
  // project. An explicit root is trusted unless it is home or above it.
  if (root && (root.p.length < 2 || (home && under(home.p, root.p)))) root = null
  if (root && !given && home && root.p.length === home.p.length + 1 && under(root.p, home.p) && SHELF.has(root.p[home.p.length])) root = null
  // A project that lives inside a temp folder has real neighbours there, so
  // that temp folder stops counting as temp. Windows can name the same folder
  // in a short form (SAMUEL~1) or, in Git Bash, as /tmp: those go together.
  if (root) {
    const windows = root.p[0] !== '/'
    const inWinTemp = windows && (winTemp(root.p) || temps.some((t) => winTemp(t) && t.length === 6 && under(root.p, t)))
    const inAny = inWinTemp || temps.some((t) => under(root.p, t))
    temps = temps.filter((t) => !under(root.p, t) && !(inAny && windows && (t[1] === 'tmp' || (winTemp(t) && t.length === 6))))
  }
  const file = str(c.script)
  const at = file ? absPath(file + '/..') || absPath(cwd + '/' + file + '/..') : null
  return {
    scriptDir: at ? at.show : root ? root.show.replace(/\/$/, '') + '/' + SCRIPT : null,
    cwd: absPath(cwd) ? absPath(cwd).show : null,
    home: home ? home.p : null,
    homeShow: home ? home.show : null,
    tmpShow: tmp ? tmp.show : '/tmp',
    temps,
    root: root ? root.p : null,
    rootShow: root ? root.show : null,
    noGit: c.git === false,
  }
}

// C:/Users/<anyone>/AppData/Local/Temp, or a folder inside it.
const winTemp = (p) => p[1] === 'users' && p[3] === 'appdata' && p[4] === 'local' && p[5] === 'temp'

// Stands for the folder a script file sits in, when the caller did not say
// which file it is. It is taken to be one level below the project folder.
export const SCRIPT = '~script~'

// The folder name that stands for a fresh folder made by mktemp and friends.
export const FRESH = '~fresh-temp~'

// /dev/null, NUL: writing to or removing these loses nothing.
export const isNull = (p) => p[p.length - 1] === 'nul' || (p.length === 3 && p[1] === 'dev' && /^(null|stdout|stderr|tty|zero|full)$/.test(p[2]))

const inHome = (p, pl, list) => !!pl.home && list.some((x) => under(p, [...pl.home, ...x]))

export function isSecret(p, pl) {
  if (p[p.length - 1] === '.credentials.json') return true
  if (p[0] === '/' && SECRET_SYS.some((x) => ('/' + p.slice(1).join('/')).startsWith(x))) return true
  return inHome(p, pl, SECRET_HOME)
}

// Files in secret places that hold the actual key or password.
export function isPrivateKey(p, pl) {
  const last = p[p.length - 1]
  if (!isSecret(p, pl) || last.endsWith('.pub')) return false
  if (pl.home && under(p, [...pl.home, '.ssh'])) return last.startsWith('id_') || last.endsWith('.pem') || last.endsWith('.key')
  return last !== 'passwd' && !(pl.home && under(p, [...pl.home, '.aws']) && last === 'config')
}

// A wildcard that only matches rebuildable files, such as *.pyc or *.egg-info.
export const regenWild = (last) => REGEN_EXT.some((x) => last.endsWith('*' + x))

export const userCache = (p, pl) => inHome(p, pl, HOME_CACHE)

export function systemPath(p) {
  if (p[0] !== '/') return WIN_SYS.has(p[1])
  if (p.length === 2 && ['home', 'root', 'users', 'var', 'opt', 'srv', 'mnt', 'private', 'volumes'].includes(p[1])) return true
  return UNIX_SYS.has(p[1]) && !(p[1] === 'usr' && p[2] === 'local' && p.length > 4)
}
