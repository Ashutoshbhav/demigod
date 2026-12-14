// git commands that throw work away.
import { CAUTION, DANGER, add } from './rank.js'
import { longHas, shortHas, splitArgs } from './words.js'

const TAKES = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env'])

// Words that mean "every file": . ./ * :/ ..
const EVERY = /^(\.{1,2}\/?|\*|\.\/\*|:\/|:\/\*|:\(top\)\.?|\*\*)$/

// args: words after "git". text: runs nested shell text through the classifier.
export function gitRule(args, st, text) {
  let i = 0
  while (i < args.length && args[i].p[0] === '-') {
    const t = args[i].p
    const al = t === '-c' && args[i + 1] ? /^alias\.[^=]+=(!?)([\s\S]*)$/i.exec(args[i + 1].p) : null
    if (al) text((al[1] ? '' : 'git ') + al[2])
    i += TAKES.has(t) ? 2 : 1
  }
  if (i >= args.length) return
  const sub = args[i].p.toLowerCase()
  const rest = args.slice(i + 1)
  const { flags, ops } = splitArgs(rest)
  const op = ops.map((w) => w.p)
  const bar = rest.findIndex((w) => w.p === '--')
  const after = bar >= 0 ? rest.slice(bar + 1).map((w) => w.p) : null
  const danger = (rule, why, t) => add(st, DANGER, rule, why, t)
  const caution = (rule, why, t) => add(st, CAUTION, rule, why, t)
  const lost = 'This throws away every change that is not committed yet'

  if (sub === 'reset') {
    if (longHas(flags, '--hard', 4)) return danger('git-reset-hard', lost)
    if (longHas(flags, '--merge', 4) || longHas(flags, '--keep', 4)) caution('git-reset', 'This can drop changes that are not committed')
  } else if (sub === 'clean') {
    let force = longHas(flags, '--force', 3)
    let dry = longHas(flags, '--dry-run', 3)
    for (const f of flags) {
      if (f[1] === '-') continue
      const letters = f.slice(1).split('e')[0]
      if (letters.includes('f')) force = true
      if (letters.includes('n')) dry = true
    }
    if (args.slice(0, i).some((w) => /^clean\.requireforce=(false|0|no|off)$/i.test(w.p))) force = true
    if (force && !dry) danger('git-clean', 'This deletes every file that git does not track yet')
  } else if (sub === 'push') {
    if (longHas(flags, '--dry-run', 5) || shortHas(flags, 'n')) return
    const where = op.join(' ')
    if (longHas(flags, '--mirror', 4)) return danger('git-push-mirror', 'This makes the remote copy match this one exactly and can delete its branches', where)
    if (flags.some((f) => /^--for(ce?)?$/.test(f)) || shortHas(flags, 'f') || op.slice(1).some((o) => o[0] === '+')) {
      return danger('git-push-force', 'This overwrites the history on the remote copy', where)
    }
    if (longHas(flags, '--delete', 4) || shortHas(flags, 'd') || op.slice(1).some((o) => o[0] === ':' && o.length > 1) || longHas(flags, '--prune', 5)) {
      return danger('git-push-delete', 'This deletes a branch or tag on the remote copy', where)
    }
    if (flags.some((f) => f.startsWith('--force-with'))) caution('git-push-lease', 'This rewrites the remote branch if nobody else changed it', where)
  } else if (sub === 'checkout' || sub === 'switch') {
    if (shortHas(flags, 'p') || longHas(flags, '--patch', 4)) return
    if (shortHas(flags, 'f') || longHas(flags, '--force', 4) || longHas(flags, '--discard-changes', 5)) return danger('git-discard', lost)
    const ours = flags.some((f) => f === '--ours' || f === '--theirs')
    if (sub === 'checkout' && (after || op).some((o) => EVERY.test(o))) {
      return ours ? caution('git-discard', 'This settles every conflict one way') : danger('git-discard', lost)
    }
    if (after && after.length) return caution('git-discard-file', 'This throws away uncommitted changes in', after.join(' '))
    if (shortHas(flags, 'B') || shortHas(flags, 'C')) caution('git-branch-reset', 'This moves an existing branch')
  } else if (sub === 'restore') {
    if (shortHas(flags, 'p') || longHas(flags, '--patch', 4)) return
    const staged = longHas(flags, '--staged', 4) || shortHas(flags, 'S')
    const tree = longHas(flags, '--worktree', 4) || shortHas(flags, 'W')
    if (staged && !tree) return
    if (op.some((o) => EVERY.test(o))) return danger('git-discard', lost)
    if (op.length) caution('git-discard-file', 'This throws away uncommitted changes in', op.join(' '))
  } else if (sub === 'stash') {
    const a = (op[0] || '').toLowerCase()
    if (a === 'drop' || a === 'clear') danger('git-stash-' + a, a === 'clear' ? 'This deletes every stashed change' : 'This deletes a stashed change')
  } else if (sub === 'branch') {
    if (shortHas(flags, 'D') || (longHas(flags, '--delete', 4) && longHas(flags, '--force', 4))) caution('git-branch-delete', 'This deletes a local branch even if it is not merged', op.join(' '))
  } else if (sub === 'rm') {
    if (longHas(flags, '--cached', 4) || longHas(flags, '--dry-run', 4) || shortHas(flags, 'n')) return
    if (op.some((o) => EVERY.test(o))) return danger('git-rm-all', 'This deletes every tracked file in this folder')
    caution('git-rm', 'This deletes tracked files', op.join(' '))
  } else if (sub === 'reflog') {
    if ((op[0] === 'expire' && flags.some((f) => /^--expire(-unreachable)?=(now|all|0)/.test(f))) || op[0] === 'delete') {
      danger('git-reflog', 'This removes the record git needs to bring back lost commits')
    }
  } else if (sub === 'filter-repo') danger('git-rewrite', 'This rewrites the whole history of this project')
  else if (sub === 'filter-branch') caution('git-rewrite', 'This rewrites the history of this project')
  else if (sub === 'read-tree') {
    if (longHas(flags, '--reset', 4) && shortHas(flags, 'u')) danger('git-reset-hard', lost)
  } else if (sub === 'checkout-index') {
    if (shortHas(flags, 'a') && shortHas(flags, 'f')) danger('git-discard', lost)
  } else if (sub === 'update-ref') {
    if (shortHas(flags, 'd')) caution('git-ref-delete', 'This deletes a git reference', op.join(' '))
  } else if (sub === 'gc' || sub === 'prune') {
    if (sub === 'prune' || flags.some((f) => /^--prune=(now|all)/.test(f))) caution('git-prune', 'This removes lost commits for good')
  } else if (sub === 'worktree') {
    if (op[0] === 'remove' && (longHas(flags, '--force', 4) || shortHas(flags, 'f'))) caution('git-worktree', 'This deletes a worktree and any uncommitted changes in it', op[1])
  } else if (sub === 'submodule') {
    if (op[0] === 'foreach') {
      const k = rest.findIndex((w) => w.p === 'foreach')
      const cmd = rest.slice(k + 1)
      while (cmd.length && cmd[0].p[0] === '-') cmd.shift()
      text(cmd.map((w) => w.p).join(' '))
    } else if (op[0] === 'deinit' && (shortHas(flags, 'f') || longHas(flags, '--force', 4))) caution('git-submodule', 'This clears a submodule folder')
  } else if (sub === 'config') {
    // An alias that starts with ! runs a shell command whenever it is used.
    const k = op.findIndex((o) => /^alias\./i.test(o))
    if (k >= 0 && op[k + 1] && op[k + 1][0] === '!') text(op[k + 1].slice(1))
  } else if (sub === 'rebase' || sub === 'bisect') {
    rest.forEach((w, k) => {
      if ((w.p === '-x' || w.p === '--exec') && rest[k + 1]) text(rest[k + 1].p)
      else if (w.p.startsWith('--exec=')) text(w.p.slice(7))
    })
    if (sub === 'bisect' && op[0] === 'run') text(rest.slice(1).map((w) => w.p).join(' '))
  }
}
