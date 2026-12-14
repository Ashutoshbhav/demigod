// Disk tools, key files, cloud storage and a few rare wipers.
import { CAUTION, DANGER, add, emptied, overwrite, zoneOf } from './rank.js'
import { isPrivateKey } from './paths.js'
import { longHas, shortHas, splitArgs } from './words.js'
import { infraRule } from './infra.js'
import { mirrorRule, moveRule, wordTargets } from './delete.js'

const DISK = new Set(['mke2fs', 'wipefs', 'diskpart', 'sfdisk', 'sgdisk', 'blkdiscard', 'format-volume', 'clear-disk',
  'initialize-disk', 'remove-partition', 'remove-volume', 'reset-physicaldisk', 'newfs', 'newfs_hfs', 'newfs_apfs'])

const disk = (st, why, t) => add(st, DANGER, 'disk-tool', why || 'This erases or reformats a whole disk', t)

export function diskRule(name, args, st) {
  const t = args.map((w) => w.p)
  const low = t.map((x) => x.toLowerCase())
  if (name === 'dd') {
    const of = low.findIndex((x) => x.startsWith('of='))
    if (of < 0) return
    const w = { ...args[of], t: args[of].t.slice(3), p: args[of].p.slice(3) }
    if (/^\/dev\/(null|stdout|stderr|tty|zero)$|^nul$/i.test(w.p)) return
    if (/^\/dev\/|^\\\\\.\\|^\/\/\.\//.test(w.p)) return disk(st, 'This writes over a whole disk', w.p)
    for (const x of wordTargets(w, st)) overwrite(x, false, st)
    return
  }
  if (low.includes('--help') || low.includes('-h') || low.includes('--version') || low.includes('-whatif')) return
  if (name.startsWith('mkfs') || DISK.has(name)) {
    const ops = splitArgs(args).ops
    const own = (w) => wordTargets(w, st).every((x) => x.p && ['project', 'temp'].includes(zoneOf(x.p, st)))
    if ((name === 'wipefs' && !shortHas(splitArgs(args).flags, 'a')) || (ops.length && !/^[a-z-]+$/.test(ops[0].p) && name !== 'diskpart' && !name.includes('-') && ops.some((w) => /\.(img|iso|raw|bin)$/.test(w.p) && own(w)))) return
    return disk(st, '', t.find((x) => /^\/dev\//.test(x)) || name)
  }
  if (name === 'fdisk' || name === 'parted' || name === 'gdisk') {
    if (low.some((x) => /^-[a-z]*l$/.test(x) || x === '--list' || x === 'print' || x === 'unit')) return
    if (splitArgs(args).ops.length) disk(st, '', name)
  } else if (name === 'format') {
    if (low.some((x) => /^[a-z]:[\\/]?$/.test(x))) disk(st, '', t.find((x) => /^[a-zA-Z]:/.test(x)))
  } else if (name === 'diskutil') {
    if (/^(erase|partition|zero|random|secureerase|reformat)/.test(low[0] || '') || (low[0] === 'apfs' && /^(delete|erase)/.test(low[1] || ''))) disk(st, '', t.slice(1).join(' '))
  } else if (name === 'cryptsetup') {
    if (/^(luksformat|erase|lukserase)$/.test(low.find((x) => x[0] !== '-') || '')) disk(st)
  } else if (name === 'zpool' || name === 'zfs') {
    if (low[0] === 'destroy') disk(st, '', t.slice(1).join(' '))
  } else if (/^(lv|vg|pv)remove$/.test(name)) disk(st, '', t.join(' '))
  else if (name === 'nvme') {
    if (low[0] === 'format' || low[0] === 'sanitize') disk(st)
  } else if (name === 'hdparm') {
    if (low.some((x) => x.startsWith('--security-erase'))) disk(st)
  } else if (name === 'cipher') {
    if (low.some((x) => /^\/w/.test(x))) add(st, CAUTION, 'disk-free-space', 'This wipes the free space of a disk')
  }
}

// ---- key files: reading, overwriting

const READERS = new Set(['cat', 'head', 'tail', 'less', 'more', 'bat', 'type', 'gc', 'get-content', 'base64', 'xxd', 'od',
  'strings', 'nl', 'tac', 'awk', 'grep', 'sed', 'cut', 'cp', 'copy', 'copy-item', 'cpi', 'scp', 'rsync', 'certutil', 'select-string'])
const WRITERS = new Set(['tee', 'truncate', 'set-content', 'sc', 'out-file', 'clear-content', 'clc', 'add-content', 'ac',
  'tee-object', 'export-csv', 'ln', 'sponge', 'install'])
const COPIERS = new Set(['cp', 'copy', 'copy-item', 'cpi', 'scp', 'rsync', 'install', 'ln', 'xcopy'])
const MOVERS = new Set(['mv', 'move', 'move-item', 'mi', 'ren', 'rename', 'rename-item', 'rni'])
const KEY_VALUES = new Set(['-i', '-F', '-o', '-P', '-l', '-c', '-S', '-J', '-e'])

const readsKey = (w, st) => {
  for (const t of wordTargets(w, st)) {
    if (t.p && isPrivateKey(t.p, st.pl)) add(st, DANGER, 'read-secret', 'This reads or copies a file that holds passwords or sign-in keys', t.show)
  }
}

export function fileRule(name, args, st) {
  let { flags, ops } = splitArgs(args)
  if (st.mode === 'ps') {
    ops = args.filter((w, i) => w.q0 || (w.t[0] !== '-' && !(args[i - 1] && !args[i - 1].q0 && /^-(value|encoding|erroraction|ea|filter|itemtype|delimiter)$/i.test(args[i - 1].t))))
  }
  const low = flags.map((f) => f.toLowerCase())
  if (name === 'scp' || name === 'rsync') ops = args.filter((w, i) => w.p[0] !== '-' && !(args[i - 1] && KEY_VALUES.has(args[i - 1].p)))
  const copies = COPIERS.has(name)
  const dst = copies || MOVERS.has(name) ? ops[ops.length - 1] : null
  if (READERS.has(name)) for (const w of copies ? ops.slice(0, -1) : ops) readsKey(w, st)
  if (name === 'curl') {
    args.forEach((w, i) => {
      const m = /(?:^|=)@(.+)$/.exec(w.p)
      if (m) readsKey({ ...w, t: m[1], p: m[1], brace: false }, st)
      const b = args[i - 1] ? args[i - 1].p : ''
      if (b === '-T' || b === '--upload-file') readsKey(w, st)
    })
  }
  const write = (w, append) => {
    for (const t of wordTargets(w, st)) overwrite(t, append, st)
  }
  if (name === 'curl' || name === 'wget' || name === 'invoke-webrequest' || name === 'iwr') {
    args.forEach((w, i) => {
      if (i && /^(-o|-O|--output|--output-document|-outfile)$/i.test(args[i - 1].p) && !(name === 'curl' && args[i - 1].p === '-O')) write(w, false)
    })
  }
  if (WRITERS.has(name)) {
    const append = low.includes('-a') || low.some((f) => f.startsWith('--append') || (f.length > 2 && '-append'.startsWith(f))) || name === 'add-content' || name === 'ac'
    for (const w of name === 'ln' || name === 'install' ? ops.slice(-1) : name === 'set-content' || name === 'add-content' || name === 'sc' || name === 'ac' ? ops.slice(0, 1) : ops) write(w, append)
  } else if ((name === 'sed' && (shortHas(flags, 'i') || longHas(flags, '--in-place', 4))) || (name === 'perl' && shortHas(flags, 'i'))) {
    for (const w of ops) write(w, false)
  }
  if (copies && dst && ops.length > 1) write(dst, false)
  const empties = (list) => {
    for (const w of list) for (const t of wordTargets(w, st)) emptied(t, st)
  }
  if (name === 'truncate') {
    // "-s +10M" and "-s 10G" make a file bigger. "-s 0" and "-s 100" cut it.
    const k = args.findIndex((w) => /^(-[a-z]*s|--size)/.test(w.p))
    const own = k < 0 ? '' : args[k].p.replace(/^(-[a-z]*s|--size=?)/, '')
    const size = own || (args[k + 1] || { p: '' }).p
    if (k >= 0 && /^([-<%\/]|\d+$)/.test(size)) empties(ops.filter((w) => own || w !== args[k + 1]))
  } else if (name === 'clear-content' || name === 'clc') empties(ops)
  else if ((name === 'set-content' || name === 'sc') && ops[0]) {
    const v = args.find((w, i) => (i && /^-value$/i.test(args[i - 1].t)) || (w === ops[1]))
    if (v && (v.t.trim() === '' || (v.t === '$null' && !v.q0))) empties(ops.slice(0, 1))
  } else if (copies && dst && ops.some((w) => w !== dst && w.p === '/dev/null')) empties([dst])
  if ((name === 'new-item' || name === 'ni') && low.some((f) => f.length > 2 && '-force'.startsWith(f)) && !low.includes('-value') && !args.some((w) => /^(directory|junction|symboliclink)$/i.test(w.t))) {
    for (const t of wordTargets(ops[0] || { t: 'x', p: 'x' }, st)) if (t.p && ['outside', 'system'].includes(zoneOf(t.p, st))) add(st, CAUTION, 'empty-file', 'This empties the file if it is already there', t.show)
  }
  if (MOVERS.has(name)) {
    const t = args.findIndex((w) => w.p === '-t' || w.p.startsWith('--target-directory'))
    if (ops.length > 1 && t < 0) {
      moveRule(ops.slice(0, -1), dst, st)
      write(dst, false)
    } else if (t >= 0) moveRule(ops.filter((w) => w !== args[t + 1]), args[t + 1], st)
  }
  if (name === 'rsync' && low.some((f) => f.startsWith('--delete')) && !longHas(flags, '--dry-run', 5) && !shortHas(flags, 'n') && dst) {
    mirrorRule(dst, st, /^[\w.-]+(@[\w.-]+)?:(?![\\/]{0,1}$)/.test(dst.p) && !/^[A-Za-z]:[\\/]/.test(dst.p))
  }
  if (name === 'robocopy' && !args.some((w) => /^\/l$/i.test(w.p))) {
    const paths = args.filter((w) => !/^\/+[a-z]+(:.*)?$/i.test(w.p))
    if (args.some((w) => /^\/+(mir|purge)$/i.test(w.p)) && paths[1]) mirrorRule(paths[1], st, false)
    if (args.some((w) => /^\/+move?$/i.test(w.p)) && paths[1]) moveRule([paths[0]], paths[1], st)
  }
}

// ---- cloud and system leftovers

export function rareRule(name, args, st) {
  const t = args.map((w) => w.p)
  const low = t.map((x) => x.toLowerCase())
  const line = low.join(' ')
  const cloud = (why) => add(st, DANGER, 'cloud-delete', why || 'This deletes many files in cloud storage', t.filter((x) => /:\/\//.test(x)).join(' '))
  const dry = /--dry-?run/.test(line)
  if (name === 'aws') {
    if (!dry && /^s3 (rm .*--recursive|rb .*--force|sync .*--delete)/.test(line.replace(/^(--\S+ \S+ )+/, ''))) cloud()
    else if (!dry && !low.includes('help')) {
      infraRule(name, args, st)
      if (/\b(delete|terminate|remove)-/.test(line)) add(st, CAUTION, 'cloud-change', 'This deletes something in the cloud')
    }
  } else if (name === 'gsutil' || name === 'gcloud') {
    if (/\brm .*(-r|--recursive|\*\*)|\brm -[a-z]*r|\brsync .*-d\b/.test(line)) cloud()
    else infraRule(name, args, st)
    if (/\bdelete\b/.test(line)) add(st, CAUTION, 'cloud-change', 'This deletes something in the cloud')
  } else if (name === 'az' && /delete-batch/.test(line)) cloud()
  else if (name === 'rclone') {
    if (!dry && /^(sync|purge|delete|move)\b/.test(line)) cloud('This can delete many files in the target folder')
  } else if (name === 'gh' && low[0] === 'repo' && low[1] === 'delete') add(st, DANGER, 'repo-delete', 'This deletes a whole repository on GitHub', t[2])
  else if (name === 'gh' && low[0] === 'api' && /(^| )(-x ?|--method[ =])delete\b/.test(line)) {
    const whole = t.find((x) => /^\/?repos\/[^/]+\/[^/]+\/?$/.test(x))
    add(st, whole ? DANGER : CAUTION, 'repo-delete', whole ? 'This deletes a whole repository on GitHub' : 'This deletes something on GitHub', whole || '')
  } else if (name === 'crontab' && low.includes('-r')) add(st, DANGER, 'cron-delete', 'This deletes every scheduled job of this user')
  else if (name === 'userdel' || name === 'deluser') {
    if (/(^| )(-[a-z]*r|--remove|--remove-home)/.test(line)) add(st, DANGER, 'user-delete', 'This deletes a user and their home folder', t[t.length - 1])
  } else if (name === 'vssadmin' || name === 'wbadmin' || name === 'tmutil') {
    if (/^delete/.test(line)) add(st, DANGER, 'backup-delete', 'This deletes backups')
  } else if (name === 'wsl' && low.includes('--unregister')) add(st, DANGER, 'wsl-delete', 'This deletes a whole Linux install with all its files', t[t.length - 1])
  else if (name === 'clear-recyclebin') add(st, DANGER, 'trash-empty', 'This empties the recycle bin for good')
  else if (name === 'gpg' && /--delete-secret/.test(line)) add(st, DANGER, 'delete-secret', 'This deletes a private key')
  else if (name === 'dropdb') add(st, DANGER, 'sql-drop', 'This deletes a whole database', t.filter((x) => x[0] !== '-').pop())
  else if (name === 'mysqladmin' && low.includes('drop')) add(st, DANGER, 'sql-drop', 'This deletes a whole database', t[low.indexOf('drop') + 1])
  else if (name === 'reg' && low[0] === 'delete') {
    if (low.includes('/v')) add(st, CAUTION, 'delete-registry', 'This changes the Windows registry', t[1])
    else add(st, DANGER, 'delete-registry', 'This deletes a whole branch of the Windows registry', t[1])
  } else if (name === 'chmod' || name === 'chown' || name === 'chgrp') {
    const s = splitArgs(args)
    if (!shortHas(s.flags, 'R') && !longHas(s.flags, '--recursive', 4)) return
    for (const w of s.ops.slice(1)) {
      for (const x of wordTargets(w, st)) if (x.p && ['root', 'home', 'system'].includes(zoneOf(x.p, st)) && x.g !== 'some') add(st, DANGER, 'permissions', 'This changes who can open every file in a folder your computer needs', x.show)
    }
  } else infraRule(name, args, st)
}
