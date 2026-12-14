// Finds the script files a command is about to run, so the shield can read
// inside them. "bash cleanup.sh" looks harmless until you open cleanup.sh.
// Pure text: nothing here touches the disk.
const RUNNERS = { bash: 'sh', sh: 'sh', zsh: 'sh', dash: 'sh', ksh: 'sh', source: 'sh', '.': 'sh',
  python: 'py', python3: 'py', py: 'py', node: 'js', bun: 'js', deno: 'js', pwsh: 'ps', powershell: 'ps', 'powershell.exe': 'ps' }
const ENDINGS = { sh: 'sh', bash: 'sh', zsh: 'sh', ps1: 'ps', py: 'py', js: 'js', mjs: 'js', cjs: 'js' }

const bare = (word) => word.replace(/^(['"])(.*)\1$/, '$2')

// [{ path, kind }] for each script the command starts, at most five.
export function scriptsIn(command) {
  const found = []
  for (const part of String(command).slice(0, 20000).split(/&&|\|\||[;|\n&]/)) {
    const words = (part.match(/"[^"]*"|'[^']*'|[^\s]+/g) || []).map(bare)
    while (words.length && (/^\w+=/.test(words[0]) || ['sudo', 'env', 'nohup', 'time', 'exec', 'command'].includes(words[0]))) words.shift()
    if (!words.length) continue
    const first = words[0]
    const runner = RUNNERS[first.split(/[\\/]/).pop().toLowerCase()]
    let path = first
    let kind = ENDINGS[(/\.(\w+)$/.exec(first) || [])[1]]
    if (runner) {
      // Code given on the command line is already read by the guard itself.
      if (words.some((w) => /^-(c|e|command|encodedcommand|m)$/i.test(w))) continue
      path = words.slice(1).find((w) => !/^-/.test(w) && !['run', 'bypass', 'unrestricted', 'remotesigned'].includes(w.toLowerCase()))
      kind = ENDINGS[(/\.(\w+)$/.exec(path || '') || [])[1]] || runner
    }
    if (path && kind && !/[$*`<>]/.test(path)) found.push({ path, kind })
  }
  return found.slice(0, 5)
}

// The script's text as a command the guard can judge.
export function asCommand(text, kind) {
  const body = text.slice(0, 200000)
  if (kind === 'py') return { shell: 'bash', command: "python3 - <<'DEMIGOD_END'\n" + body + '\nDEMIGOD_END' }
  if (kind === 'js') return { shell: 'bash', command: "node - <<'DEMIGOD_END'\n" + body + '\nDEMIGOD_END' }
  return { shell: kind === 'ps' ? 'powershell' : 'bash', command: body }
}
