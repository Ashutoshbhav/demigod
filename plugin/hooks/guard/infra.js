// Commands that take down live systems or the data they store: terraform,
// kubectl, helm, pulumi, docker and the reset commands of common frameworks.
import { CAUTION, DANGER, add } from './rank.js'

const LIVE = 'This takes down a live system'
const DATA = 'This deletes stored data for good'
const SMALL = 'This removes something that is running or stored, but it can usually be made again'

// Options that take their value as the next word, so it is not read as a command.
const VALUE = {
  kubectl: '-n --namespace --context --kubeconfig -f --filename -l --selector -o --output --cluster --user --as --timeout --grace-period -s --server --token -k',
  helm: '-n --namespace --kube-context --kubeconfig --timeout --description',
  docker: '-H --host --context -c --config -l --log-level -f --file -p --project-name --profile --env-file --project-directory --filter -t --timeout --rmi',
  pulumi: '-s --stack -C --cwd --config-file -p --parallel -m --message',
  terraform: '',
}

function commands(args, kind) {
  const takes = VALUE[kind].split(' ')
  const words = []
  for (let i = 0; i < args.length; i++) {
    const t = args[i].p
    if (t === '--') break
    if (t[0] === '-' && t.length > 1) {
      if (takes.includes(t)) i++
    } else words.push(t.toLowerCase())
  }
  return words
}

const BIG = /^(ns|namespaces?|pvc|persistentvolumeclaims?|pv|persistentvolumes?|crds?|customresourcedefinitions?(\..*)?|all|nodes?)$/

function kubernetes(args, flags, st) {
  const w = commands(args, 'kubectl')
  if (w[0] !== 'delete' || flags.some((f) => /^--dry-run(=(client|server))?$/.test(f))) return
  const kinds = w.slice(1).flatMap((x, i) => (x.includes('/') ? [x.split('/')[0]] : i === 0 ? x.split(',') : []))
  const all = flags.some((f) => /^(--all|--all=true|-A|--all-namespaces)$/.test(f))
  const listed = w.length === 1 && !args.some((x) => /^(-f|-k|-l|--filename|--kustomize|--selector|--raw)/.test(x.p))
  if (listed) add(st, DANGER, 'infra-delete', 'This deletes whatever another command lists from a live system', '')
  else if (all || kinds.some((k) => BIG.test(k))) add(st, DANGER, 'infra-delete', LIVE, w.slice(1).join(' ') || '--all')
  else add(st, CAUTION, 'infra-small', SMALL, w.slice(1).join(' '))
}

function docker(name, args, flags, st) {
  const w = commands(args, 'docker')
  const compose = /compose$/.test(name) || w[0] === 'compose'
  const [a, b] = compose && w[0] === 'compose' ? w.slice(1) : w
  const volumes = flags.some((f) => /^(-v|--volumes|--volumes=true)$/.test(f))
  if (compose) {
    if (a === 'down' && volumes) add(st, DANGER, 'infra-delete', DATA, 'volumes of this compose project')
    else if (a === 'rm') add(st, CAUTION, 'infra-small', SMALL)
    return
  }
  const gone = b === 'rm' || b === 'remove' || b === 'prune'
  if (a === 'volume' && gone) add(st, DANGER, 'infra-delete', DATA, w.slice(2).join(' ') || 'every unused volume')
  else if (a === 'system' && b === 'prune' && volumes) add(st, DANGER, 'infra-delete', DATA, 'every unused volume')
  else if (a === 'system' && b === 'reset') add(st, DANGER, 'infra-delete', DATA, 'all containers, images and volumes')
  else if (a === 'stack' && gone) add(st, DANGER, 'infra-delete', LIVE, w.slice(2).join(' '))
  else if (a === 'rm' || a === 'rmi' || gone) add(st, CAUTION, 'infra-small', SMALL, w.slice(a === 'rm' || a === 'rmi' ? 1 : 2).join(' '))
}

// Whole-command patterns: tool name, then what the rest must look like.
const RESETS = [
  [/^(cdk|sst|copilot)$/, /^(destroy|remove|app delete)\b/], [/^(sls|serverless)$/, /^remove\b/], [/^cdktf$/, /^destroy\b/], [/^eksctl$/, /^delete (cluster|nodegroup)\b/],
  [/^(fly|flyctl)$/, /^(apps? destroy|destroy|volumes? (destroy|delete))\b/], [/^heroku$/, /^(apps:destroy|pg:reset|addons:destroy)\b/],
  [/^gcloud$/, /\b(projects|clusters|instances|databases|disks) delete\b/], [/^az$/, /^(group|aks|vm|storage account|sql (db|server)) delete\b/],
  [/^aws$/, /\b(delete-(stack|db-instance|db-cluster|table|cluster|file-system|volume|hosted-zone|bucket|user-pool)|terminate-instances)\b/],
]
const DB_RESETS = [
  [/^prisma$/, /^(migrate reset|db push .*--force-reset)\b/], [/^(rails|rake)$/, /\bdb:(drop|reset|purge|migrate:reset)\b/], [/^artisan$/, /^(migrate:(fresh|reset|refresh)|db:wipe)\b/],
  [/^manage\.py$/, /^(flush|reset_db)\b/], [/^(sequelize|sequelize-cli)$/, /^db:drop\b/], [/^typeorm$/, /^schema:drop\b/], [/^supabase$/, /^db reset\b.*--(linked|db-url)\b/],
]

export function infraRule(name, args, st) {
  const p = args.map((w) => w.p)
  const flags = p.filter((x) => x[0] === '-')
  if (flags.some((f) => f === '--help' || f === '-help' || f === '-h' || f === '--dry-run' || f === '--dryrun')) return
  if (name === 'kubectl' || name === 'oc') return kubernetes(args, flags, st)
  if (/^(docker|podman|nerdctl|docker-compose|podman-compose)$/.test(name)) return docker(name, args, flags, st)
  if (name === 'helm') {
    if (/^(uninstall|delete|del|un)$/.test(commands(args, 'helm')[0] || '')) add(st, DANGER, 'infra-delete', LIVE, commands(args, 'helm').slice(1).join(' '))
    return
  }
  if (name === 'pulumi') {
    const w = commands(args, 'pulumi')
    if ((w[0] === 'destroy' || w[0] === 'down') && !flags.includes('--preview-only')) add(st, DANGER, 'infra-delete', LIVE)
    else if (w[0] === 'stack' && w[1] === 'rm') add(st, flags.includes('--force') || flags.includes('-f') ? DANGER : CAUTION, 'infra-delete', LIVE, w[2])
    return
  }
  if (name === 'terraform' || name === 'tofu' || name === 'terragrunt') {
    const w = commands(args, 'terraform')
    const verb = w[0] === 'run-all' || w[0] === 'run' ? w[1] : w[0]
    if (verb === 'destroy' || verb === 'destroy-all' || (verb === 'apply' && flags.some((f) => /^--?destroy(=true)?$/.test(f)))) add(st, DANGER, 'infra-delete', LIVE)
    else if ((w[0] === 'state' && w[1] === 'rm') || (w[0] === 'workspace' && w[1] === 'delete')) add(st, CAUTION, 'infra-small', 'This makes terraform forget something it manages', w.slice(2).join(' '))
    return
  }
  // "php artisan x" and "python manage.py x" name the tool second.
  let tool = name
  let line = p.join(' ').toLowerCase()
  if (name === 'php' || /^py/.test(name)) {
    const m = /^(?:\S*\/)?(artisan|manage\.py)\s(.*)$/.exec(line.slice(0, 400))
    if (!m) return
    tool = m[1]
    line = m[2]
  }
  for (const [tools, rest] of RESETS) if (tools.test(tool) && rest.test(line.replace(/(^| )--\S+(?= )/g, ' ').trim())) return add(st, DANGER, 'infra-delete', LIVE, '')
  for (const [tools, rest] of DB_RESETS) if (tools.test(tool) && rest.test(line)) return add(st, DANGER, 'sql-reset', 'This deletes every table in a database and starts again', '')
}
