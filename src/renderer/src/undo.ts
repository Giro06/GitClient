// Undo / redo for git operations, by snapshotting refs before and after each action.
// Undo restores every local branch and tag to where it was, re-checks-out the previous HEAD and,
// for commits, keeps the undone changes staged (reset --soft). Discards are backed up separately.
import type { GitResult } from '../../shared/types'

export type Git = (args: string[], input?: string) => Promise<GitResult>

export interface RefState {
  head: string | null // commit HEAD points at
  branch: string | null // checked-out branch (null = detached)
  refs: Record<string, string> // refs/heads/* and refs/tags/* -> hash
}

export type UndoKind = 'commit' | 'refs' | 'discard'

export interface UndoEntry {
  label: string
  kind: UndoKind
  before: RefState
  after: RefState
  /** discard backups: tracked changes as a stash commit, untracked files as content */
  backup?: { stash?: string; files?: { path: string; content: string }[] }
}

export async function captureState(git: Git): Promise<RefState> {
  const [head, sym, refs] = await Promise.all([
    git(['rev-parse', '-q', '--verify', 'HEAD']),
    git(['symbolic-ref', '-q', '--short', 'HEAD']),
    git(['for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/tags'])
  ])
  const map: Record<string, string> = {}
  for (const line of refs.out.split('\n')) {
    const [name, hash] = line.split(' ')
    if (name && hash) map[name] = hash
  }
  return { head: head.ok ? head.out.trim() : null, branch: sym.ok ? sym.out.trim() || null : null, refs: map }
}

export function sameState(a: RefState, b: RefState): boolean {
  if (a.head !== b.head || a.branch !== b.branch) return false
  const keys = new Set([...Object.keys(a.refs), ...Object.keys(b.refs)])
  for (const k of keys) if (a.refs[k] !== b.refs[k]) return false
  return true
}

/** Which kind of undo a git command needs; null = not undoable (fetch, push, stash...). */
export function undoKindFor(args: string[]): UndoKind | null {
  const cmd = args[0]
  if (cmd === 'commit') return 'commit'
  if (cmd === 'fetch' && args[1] === '.') return 'refs' // local fast-forward of a branch
  if (['merge', 'rebase', 'reset', 'cherry-pick', 'revert', 'pull', 'switch', 'checkout', 'branch', 'tag'].includes(cmd)) {
    if (args.includes('--abort') || args.includes('--continue')) return cmd === 'merge' || cmd === 'rebase' ? null : 'refs'
    return 'refs'
  }
  return null
}

/**
 * Move every branch/tag back to `target` and check out its HEAD.
 * `soft` keeps the index/worktree (used when undoing a commit so its changes return as staged);
 * otherwise `reset --keep` moves HEAD but refuses to clobber local changes.
 */
export async function restoreState(git: Git, target: RefState, soft: boolean): Promise<GitResult> {
  const now = await captureState(git)
  const fail = (r: GitResult): GitResult => ({ ...r, ok: false })
  const update = async (skip: string | null): Promise<GitResult | null> => {
    const keys = new Set([...Object.keys(now.refs), ...Object.keys(target.refs)])
    for (const k of keys) {
      if (k === skip || now.refs[k] === target.refs[k]) continue
      const r = target.refs[k] ? await git(['update-ref', k, target.refs[k]]) : await git(['update-ref', '-d', k])
      if (!r.ok) return fail(r)
    }
    return null
  }
  const curRef = now.branch ? `refs/heads/${now.branch}` : null

  if (target.branch && target.branch !== now.branch) {
    // Different branch was checked out: fix all refs except the one we're on, switch, then fix that one.
    const e1 = await update(curRef)
    if (e1) return e1
    const sw = await git(['switch', target.branch])
    if (!sw.ok) return fail(sw)
    if (curRef) {
      const r = target.refs[curRef] ? await git(['update-ref', curRef, target.refs[curRef]]) : await git(['update-ref', '-d', curRef])
      if (!r.ok) return fail(r)
    }
    return { ok: true, out: '', err: '' }
  }

  if (!target.branch && target.head && (now.branch || now.head !== target.head)) {
    const e1 = await update(null)
    if (e1) return e1
    const sw = await git(['switch', '--detach', target.head])
    return sw.ok ? { ok: true, out: '', err: '' } : fail(sw)
  }

  // Same branch: other refs first, then move the checked-out branch with reset.
  const e1 = await update(curRef)
  if (e1) return e1
  if (curRef && target.refs[curRef] && now.refs[curRef] !== target.refs[curRef]) {
    const r = await git(['reset', soft ? '--soft' : '--keep', target.refs[curRef]])
    if (!r.ok) return fail(r)
  } else if (curRef && !target.refs[curRef] && target.head === null) {
    // Undoing the very first commit of a repo: back to an unborn branch, changes kept staged.
    const r = await git(['update-ref', '-d', curRef])
    if (!r.ok) return fail(r)
  }
  return { ok: true, out: '', err: '' }
}

/** Snapshot uncommitted work before a destructive discard so it can be brought back. */
export async function backupBeforeDiscard(
  git: Git,
  readFile: (path: string) => Promise<string>,
  untracked: string[]
): Promise<UndoEntry['backup']> {
  const st = await git(['stash', 'create'])
  const files: { path: string; content: string }[] = []
  for (const p of untracked) {
    try {
      files.push({ path: p, content: await readFile(p) })
    } catch {
      /* binary or unreadable: cannot be restored */
    }
  }
  return { stash: st.out.trim() || undefined, files }
}

export async function restoreDiscard(git: Git, writeFile: (path: string, content: string) => Promise<void>, backup: NonNullable<UndoEntry['backup']>): Promise<GitResult> {
  for (const f of backup.files ?? []) await writeFile(f.path, f.content)
  if (backup.stash) return git(['stash', 'apply', backup.stash])
  return { ok: true, out: '', err: '' }
}
