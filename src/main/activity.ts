// Activity log: the git commands that change something or talk to a remote, in memory (last 500).
// Never records stdin or stdout (commit messages, credential helper answers), only the command line,
// its result and the first part of stderr.
import type { ActivityEntry } from '../shared/types'

// First words of commands that only read; they run on every refresh and would drown the log.
const READS = new Set([
  'status', 'log', 'for-each-ref', 'rev-parse', 'show', 'diff', 'diff-tree', 'blame', 'rev-list', 'merge-base',
  'symbolic-ref', 'ls-files', 'hash-object', 'check-attr', 'cat-file', 'describe', 'shortlog', 'version', 'grep'
])

/** Strip `-c key=value` prefixes so classification looks at the real subcommand. */
function subcommand(args: string[]): { cmd: string; rest: string[] } {
  let i = 0
  while (args[i] === '-c') i += 2
  return { cmd: args[i] ?? '', rest: args.slice(i + 1) }
}

export function isLogged(args: string[]): boolean {
  const { cmd, rest } = subcommand(args)
  if (READS.has(cmd)) return false
  if (cmd === 'credential') return false // never, whatever it is
  if (cmd === 'config') return rest.some((a) => !a.startsWith('-')) && rest.filter((a) => !a.startsWith('-')).length >= 2 // writes only
  if (cmd === 'stash') return rest[0] !== 'list' && rest[0] !== 'show'
  if (cmd === 'remote') return rest.length > 0 && !['get-url', '-v', 'show'].includes(rest[0])
  if (cmd === 'worktree') return rest[0] !== 'list'
  if (cmd === 'branch') return rest.some((a) => !a.startsWith('--format') && a !== '--list' && a !== '--show-current')
  if (cmd === 'tag') return rest.length > 0 && rest[0] !== '-l' && rest[0] !== '--list'
  if (cmd === 'lfs') return !['version', 'track', 'ls-files', 'locks', 'env', 'status'].includes(rest[0]) || (rest[0] === 'track' && rest.length > 1)
  return true
}

const MAX = 500
const entries: ActivityEntry[] = []
let nextId = 1
type Listener = (e: ActivityEntry) => void
const listeners = new Set<Listener>()

export function recordActivity(repo: string, args: string[], ok: boolean, startedAt: number, err: string): void {
  if (!isLogged(args)) return
  // --progress is added by the app for its own progress bar, not something the user asked for
  const e: ActivityEntry = { id: nextId++, at: startedAt, ms: Date.now() - startedAt, repo, args: args.filter((a) => a !== '--progress'), ok, err: ok ? '' : err.trim().slice(0, 600) }
  entries.push(e)
  if (entries.length > MAX) entries.shift()
  for (const l of listeners) l(e)
}

export const activity = (): ActivityEntry[] => [...entries]
export const onActivity = (l: Listener): (() => void) => (listeners.add(l), () => listeners.delete(l))
