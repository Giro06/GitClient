import { spawn } from 'node:child_process'
import { recordActivity } from './activity'
import { existsSync } from 'node:fs'
import { basename, join } from 'node:path'
import type {
  Commit,
  CommitDetail,
  DiffOptions,
  DiffSource,
  GraphFilter,
  RebaseStep,
  FileState,
  BlameLine,
  FileHistoryEntry,
  GitResult,
  Identity,
  Worktree as WorktreeT,
  Ref,
  RepoOp,
  RepoSnapshot,
  RepoStatus,
  Stash,
  StatusFile
} from '../shared/types'

const US = '\x1f' // field separator
const RS = '\x1e' // record separator
const LOG_LIMIT = 3000

export function git(cwd: string, args: string[], input?: string, extraEnv: Record<string, string> = {}, onStderr?: (chunk: string) => void): Promise<GitResult> {
  const startedAt = Date.now()
  return new Promise((resolve) => {
    const child = spawn('git', ['-c', 'core.quotepath=off', '-c', 'color.ui=false', ...args], {
      cwd,
      // Never block on an interactive credential prompt; credential helpers still work.
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', LANG: 'en_US.UTF-8', ...extraEnv },
      windowsHide: true
    })
    const out: Buffer[] = []
    const err: Buffer[] = []
    child.stdout.on('data', (d) => out.push(d))
    child.stderr.on('data', (d) => (err.push(d), onStderr?.(d.toString('utf8'))))
    child.on('error', (e) => {
      recordActivity(cwd, args, false, startedAt, String(e))
      resolve({ ok: false, out: '', err: String(e) })
    })
    child.on('close', (code) => {
      const res = { ok: code === 0, out: Buffer.concat(out).toString('utf8'), err: Buffer.concat(err).toString('utf8') }
      recordActivity(cwd, args, res.ok, startedAt, res.err)
      resolve(res)
    })
    if (input !== undefined) child.stdin.end(input)
    else child.stdin.end()
  })
}

async function gitOut(cwd: string, args: string[]): Promise<string> {
  const r = await git(cwd, args)
  return r.ok ? r.out : ''
}

export async function isRepo(path: string): Promise<boolean> {
  const r = await git(path, ['rev-parse', '--show-toplevel'])
  return r.ok
}

export async function repoRoot(path: string): Promise<string> {
  return (await gitOut(path, ['rev-parse', '--show-toplevel'])).trim() || path
}

async function log(repo: string, hasHead: boolean, filter?: GraphFilter): Promise<Commit[]> {
  // Solo: only the chosen refs' history. Hidden: everything except those refs (unless reachable otherwise).
  const revs = filter?.solo.length ? filter.solo : ['--exclude=refs/stash', ...(filter?.hidden ?? []).map((r) => `--exclude=${r}`), '--all']
  const args = ['log', ...revs, '--date-order', `-n${LOG_LIMIT}`, `--format=%H${US}%P${US}%an${US}%ae${US}%at${US}%s${RS}`, '--']
  // `--all` already includes HEAD; on an unborn branch with no refs log fails, so bail early.
  if (!hasHead) {
    const anyRef = (await gitOut(repo, ['for-each-ref', '--count=1'])).trim()
    if (!anyRef) return []
  }
  const raw = await gitOut(repo, args)
  const commits: Commit[] = []
  for (const rec of raw.split(RS)) {
    const line = rec.replace(/^\n/, '')
    if (!line) continue
    const [hash, parents, author, email, date, subject] = line.split(US)
    commits.push({ hash, parents: parents ? parents.split(' ') : [], author, email, date: Number(date), subject })
  }
  return commits
}

async function refs(repo: string): Promise<Ref[]> {
  const raw = await gitOut(repo, [
    'for-each-ref',
    `--format=%(refname)${US}%(objectname)${US}%(*objectname)${US}%(upstream:short)${US}%(upstream:track,nobracket)${US}%(HEAD)`,
    'refs/heads',
    'refs/remotes',
    'refs/tags'
  ])
  const result: Ref[] = []
  for (const line of raw.split('\n')) {
    if (!line) continue
    const [fullName, obj, peeled, upstream, track, head] = line.split(US)
    let kind: Ref['kind']
    let name: string
    if (fullName.startsWith('refs/heads/')) {
      kind = 'head'
      name = fullName.slice(11)
    } else if (fullName.startsWith('refs/remotes/')) {
      kind = 'remote'
      name = fullName.slice(13)
      if (name.endsWith('/HEAD')) continue
    } else {
      kind = 'tag'
      name = fullName.slice(10)
    }
    const ahead = /ahead (\d+)/.exec(track)?.[1]
    const behind = /behind (\d+)/.exec(track)?.[1]
    result.push({
      name,
      fullName,
      kind,
      hash: peeled || obj,
      upstream: upstream || undefined,
      ahead: ahead ? Number(ahead) : 0,
      behind: behind ? Number(behind) : 0,
      isCurrent: head === '*'
    })
  }
  return result
}

async function stashes(repo: string): Promise<Stash[]> {
  const raw = await gitOut(repo, ['stash', 'list', `--format=%H${US}%gd${US}%gs`])
  return raw
    .split('\n')
    .filter(Boolean)
    .map((line, index) => {
      const [hash, ref, message] = line.split(US)
      return { index, ref, hash, message }
    })
}

function xyState(c: string): FileState {
  return (c === '.' ? 'M' : c) as FileState
}

async function repoOp(repo: string): Promise<RepoOp> {
  const gitDir = (await gitOut(repo, ['rev-parse', '--absolute-git-dir'])).trim()
  if (!gitDir) return null
  if (existsSync(join(gitDir, 'rebase-merge')) || existsSync(join(gitDir, 'rebase-apply'))) return 'rebase'
  if (existsSync(join(gitDir, 'MERGE_HEAD'))) return 'merge'
  if (existsSync(join(gitDir, 'CHERRY_PICK_HEAD'))) return 'cherry-pick'
  if (existsSync(join(gitDir, 'REVERT_HEAD'))) return 'revert'
  return null
}

export async function status(repo: string): Promise<RepoStatus> {
  const raw = await gitOut(repo, ['status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all'])
  const st: RepoStatus = { branch: null, head: null, ahead: 0, behind: 0, staged: [], unstaged: [], conflicted: [], op: null }
  const parts = raw.split('\0')
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    if (!p) continue
    if (p.startsWith('# branch.oid ')) {
      const oid = p.slice(13)
      st.head = oid === '(initial)' ? null : oid
    } else if (p.startsWith('# branch.head ')) {
      const h = p.slice(14)
      st.branch = h === '(detached)' ? null : h
    } else if (p.startsWith('# branch.upstream ')) {
      st.upstream = p.slice(18)
    } else if (p.startsWith('# branch.ab ')) {
      const m = /\+(\d+) -(\d+)/.exec(p)
      if (m) {
        st.ahead = Number(m[1])
        st.behind = Number(m[2])
      }
    } else if (p[0] === '1' || p[0] === '2') {
      // 1 XY sub mH mI mW hH hI path   |   2 XY sub mH mI mW hH hI Xscore path \0 origPath
      const fields = p.split(' ')
      const xy = fields[1]
      const path = fields.slice(p[0] === '1' ? 8 : 9).join(' ')
      const origPath = p[0] === '2' ? parts[++i] : undefined
      if (xy[0] !== '.') st.staged.push({ path, origPath, state: xyState(xy[0]) })
      if (xy[1] !== '.') st.unstaged.push({ path, state: xyState(xy[1]) })
    } else if (p[0] === 'u') {
      st.conflicted.push({ path: p.split(' ').slice(10).join(' '), state: 'U' })
    } else if (p[0] === '?') {
      st.unstaged.push({ path: p.slice(2), state: '?' })
    }
  }
  st.op = await repoOp(repo)
  return st
}

export async function identity(repo: string): Promise<Identity> {
  const [name, email, profile, remotes] = await Promise.all([
    gitOut(repo, ['config', 'user.name']),
    gitOut(repo, ['config', 'user.email']),
    gitOut(repo, ['config', '--local', 'gitclient.profile']),
    gitOut(repo, ['remote'])
  ])
  const first = remotes.split('\n').find(Boolean)
  const remoteUrl = first ? (await gitOut(repo, ['remote', 'get-url', first])).trim() : ''
  return { name: name.trim(), email: email.trim(), profile: profile.trim() || null, remoteUrl: remoteUrl || null }
}

export async function snapshot(repo: string, filter?: GraphFilter): Promise<RepoSnapshot> {
  const st = await status(repo)
  const [commits, refList, stashList, ident, remotes, wts] = await Promise.all([
    log(repo, st.head !== null, filter),
    refs(repo),
    stashes(repo),
    identity(repo),
    gitOut(repo, ['remote']),
    gitOut(repo, ['worktree', 'list', '--porcelain'])
  ])
  // Status of each extra worktree only when there are any (the common case is a single tree).
  const worktreeInfo = parseWorktrees(wts).length > 1 ? await worktrees(repo) : []
  return {
    path: repo,
    name: basename(repo),
    commits,
    refs: refList,
    stashes: stashList,
    status: st,
    identity: ident,
    remotes: remotes.split('\n').filter(Boolean),
    worktrees: worktreeInfo
  }
}

function parseNameStatus(raw: string): StatusFile[] {
  const parts = raw.split('\0').filter((s) => s !== '')
  const files: StatusFile[] = []
  for (let i = 0; i < parts.length; i++) {
    const code = parts[i]
    const state = code[0] as FileState
    if (state === 'R' || state === 'C') {
      files.push({ origPath: parts[i + 1], path: parts[i + 2], state })
      i += 2
    } else {
      files.push({ path: parts[i + 1], state })
      i += 1
    }
  }
  return files
}

export async function commitDetail(repo: string, hash: string): Promise<CommitDetail> {
  const meta = await gitOut(repo, ['show', '-s', `--format=%P${US}%an${US}%ae${US}%at${US}%cn${US}%ct${US}%B`, hash])
  const [parents, author, email, date, committer, commitDate, ...msg] = meta.split(US)
  const parentList = parents ? parents.split(' ') : []
  const range = parentList.length ? ['diff', parentList[0], hash] : ['diff-tree', '--root', '-r', '--no-commit-id', hash]
  const [nameStatus, numstat] = await Promise.all([gitOut(repo, [...range, '-z', '--name-status', '-M']), gitOut(repo, [...range, '-z', '--numstat', '-M'])])
  const files = parseNameStatus(nameStatus)
  // numstat -z: "added\tremoved\tpath\0", renames "added\tremoved\t\0old\0new\0"; binary = "-\t-"
  const counts = new Map<string, [number, number]>()
  const parts = numstat.split('\0')
  for (let i = 0; i < parts.length; i++) {
    const m = /^(-|\d+)\t(-|\d+)\t(.*)$/.exec(parts[i])
    if (!m) continue
    const path = m[3] === '' ? parts[(i += 2)] : m[3]
    if (m[1] !== '-') counts.set(path, [Number(m[1]), Number(m[2])])
  }
  for (const f of files) {
    const c = counts.get(f.path)
    if (c) [f.added, f.removed] = c
  }
  return {
    hash,
    parents: parentList,
    author,
    email,
    date: Number(date),
    committer,
    commitDate: Number(commitDate),
    message: msg.join(US).trimEnd(),
    files
  }
}

export async function diff(repo: string, src: DiffSource, opts: DiffOptions = {}): Promise<string> {
  const common = ['--no-ext-diff', '-M', ...(opts.ignoreWhitespace ? ['-w'] : [])]
  if (src.kind === 'worktree') return gitOut(repo, ['diff', ...common, src.hash, '--', src.path])
  if (src.kind === 'range') return gitOut(repo, ['diff', ...common, src.from, src.to, '--', src.path])
  if (src.kind === 'staged') return gitOut(repo, ['diff', '--cached', ...common, '--', src.path])
  if (src.kind === 'unstaged') {
    if (src.untracked) {
      // --no-index exits 1 when files differ, so read output regardless of exit code.
      const nullDev = process.platform === 'win32' ? 'NUL' : '/dev/null'
      return (await git(repo, ['diff', '--no-index', ...common, '--', nullDev, src.path])).out
    }
    return gitOut(repo, ['diff', ...common, '--', src.path])
  }
  if (src.parent) return gitOut(repo, ['diff', ...common, src.parent, src.hash, '--', src.path])
  return gitOut(repo, ['show', '--format=', ...common, src.hash, '--', src.path])
}

export function applyPatch(repo: string, patch: string, opts: { cached: boolean; reverse: boolean }): Promise<GitResult> {
  const args = ['apply', '--whitespace=nowarn', '--recount']
  if (opts.cached) args.push('--cached')
  if (opts.reverse) args.push('-R')
  args.push('-')
  return git(repo, args, patch)
}

export async function stagedDiff(repo: string): Promise<string> {
  return gitOut(repo, ['diff', '--cached', '--no-ext-diff', '--stat', '--patch'])
}

/** Commits that touched `path`, newest first, following renames. */
export async function fileHistory(repo: string, path: string, limit = 500): Promise<FileHistoryEntry[]> {
  const raw = await gitOut(repo, ['log', '--follow', `-n${limit}`, '-z', '--name-status', `--format=%x1e%H${US}%P${US}%an${US}%at${US}%s`, '--', path])
  const out: FileHistoryEntry[] = []
  for (const rec of raw.split(RS)) {
    if (!rec.trim()) continue
    const nl = rec.indexOf('\n')
    const header = nl === -1 ? rec : rec.slice(0, nl)
    const [hash, parents, author, date, subject] = header.replace(/\0+$/, '').split(US)
    const files = parseNameStatus(nl === -1 ? '' : rec.slice(nl + 1).replace(/^\n/, ''))
    const f = files[0]
    out.push({
      hash,
      parents: parents ? parents.split(' ') : [],
      author,
      date: Number(date),
      subject,
      path: f?.path ?? path,
      state: f?.state ?? 'M'
    })
  }
  return out
}

/** Parse `git blame --porcelain`. Commit details appear only on a commit's first chunk. */
export function parseBlame(raw: string): BlameLine[] {
  const lines = raw.split('\n')
  const meta = new Map<string, { author: string; date: number; summary: string; filename: string }>()
  const out: BlameLine[] = []
  let i = 0
  while (i < lines.length) {
    const m = /^([0-9a-f]{40}) (\d+) (\d+)/.exec(lines[i])
    if (!m) {
      i++
      continue
    }
    const [, hash, orig, final] = m
    const info = meta.get(hash) ?? { author: '', date: 0, summary: '', filename: '' }
    i++
    while (i < lines.length && !lines[i].startsWith('\t')) {
      const l = lines[i]
      if (l.startsWith('author ')) info.author = l.slice(7)
      else if (l.startsWith('author-time ')) info.date = Number(l.slice(12))
      else if (l.startsWith('summary ')) info.summary = l.slice(8)
      else if (l.startsWith('filename ')) info.filename = l.slice(9)
      i++
    }
    meta.set(hash, info)
    out.push({ hash, author: info.author, date: info.date, summary: info.summary, line: Number(final), origLine: Number(orig), origPath: info.filename, text: (lines[i] ?? '').slice(1) })
    i++
  }
  return out
}

export async function blame(repo: string, path: string, rev?: string): Promise<BlameLine[]> {
  return parseBlame(await gitOut(repo, ['blame', '--porcelain', '-M', '-C', ...(rev ? [rev] : []), '--', path]))
}

export async function changedFiles(repo: string, from: string, to: string | null): Promise<StatusFile[]> {
  return parseNameStatus(await gitOut(repo, ['diff', '-z', '--name-status', '-M', from, ...(to ? [to] : [])]))
}

/** Commits a `rebase -i onto [branch]` would replay, oldest first (merges are skipped, as git does). */
export async function rebaseTodo(repo: string, onto: string, branch = 'HEAD'): Promise<Commit[]> {
  const raw = await gitOut(repo, ['log', '--reverse', '--no-merges', `--format=%H${US}%P${US}%an${US}%ae${US}%at${US}%s${RS}`, `${onto}..${branch}`])
  return raw
    .split(RS)
    .map((r) => r.replace(/^\n/, ''))
    .filter(Boolean)
    .map((line) => {
      const [hash, parents, author, email, date, subject] = line.split(US)
      return { hash, parents: parents ? parents.split(' ') : [], author, email, date: Number(date), subject }
    })
}

/**
 * Non-interactive `git rebase -i`: our todo replaces git's (via GIT_SEQUENCE_EDITOR), squash messages are
 * accepted as git combines them, and rewords are done with an `exec git commit --amend` after the pick.
 * `editorScript` is a tiny node script (see main/index.ts) that copies a file over git's todo / leaves it.
 */
export async function rebaseInteractive(
  repo: string,
  onto: string,
  steps: RebaseStep[],
  tools: { node: string; script: string; tmpDir: string }
): Promise<GitResult> {
  const { writeFileSync } = await import('node:fs')
  const q = (s: string): string => `"${s.replace(/\\/g, '/').replace(/"/g, '\\"')}"`
  const lines: string[] = []
  steps.forEach((s, i) => {
    if (s.action === 'reword') {
      const msgFile = join(tools.tmpDir, `reword-${i}.txt`)
      writeFileSync(msgFile, s.message ?? '')
      lines.push(`pick ${s.hash}`, `exec git commit --amend --only --allow-empty -F ${q(msgFile)}`)
    } else lines.push(`${s.action} ${s.hash}`)
  })
  const todo = join(tools.tmpDir, 'todo.txt')
  writeFileSync(todo, lines.join('\n') + '\n')
  const editor = (mode: string): string => `${q(tools.node)} ${q(tools.script)} ${mode}`
  return git(repo, ['rebase', '-i', onto], undefined, {
    ELECTRON_RUN_AS_NODE: '1',
    GIT_SEQUENCE_EDITOR: `${editor('copy')} ${q(todo)}`,
    GIT_EDITOR: editor('keep')
  })
}

export type { StatusFile }

export interface LocalRepo {
  path: string
  name: string
  remoteUrl: string | null
  branch: string | null
  lastCommit: number // unix seconds, 0 = no commits
}

// Folders never worth descending into when looking for repositories.
const SKIP_DIRS = new Set(['node_modules', 'Library', 'Temp', 'Logs', 'obj', 'Build', 'Builds', 'dist', 'out', 'build', 'Pods', 'DerivedData', 'Applications', 'Movies', 'Music', 'Pictures', 'vendor', 'venv', '__pycache__'])

/** Find git repositories under `roots` (depth-limited; does not look inside a repo once found). */
export async function findRepos(roots: string[], maxDepth = 4): Promise<string[]> {
  const { readdir, stat } = await import('node:fs/promises')
  const found = new Set<string>()
  const walk = async (dir: string, depth: number): Promise<void> => {
    let entries: import('node:fs').Dirent[]
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    if (entries.some((e) => e.name === '.git')) {
      found.add(dir)
      return
    }
    if (depth >= maxDepth) return
    await Promise.all(
      entries
        .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !SKIP_DIRS.has(e.name) && !e.name.endsWith('.app'))
        .map((e) => walk(join(dir, e.name), depth + 1))
    )
  }
  for (const r of roots) {
    try {
      if ((await stat(r)).isDirectory()) await walk(r, 0)
    } catch {
      /* root missing */
    }
  }
  return [...found].sort((a, b) => a.localeCompare(b))
}

/** Name, remote, branch and last commit time for each repo (a few cheap git calls, 8 repos at a time). */
export async function describeRepos(paths: string[]): Promise<LocalRepo[]> {
  const out: LocalRepo[] = []
  const queue = [...paths]
  const worker = async (): Promise<void> => {
    for (let p = queue.shift(); p; p = queue.shift()) {
      const [remote, branch, last] = await Promise.all([
        gitOut(p, ['config', '--get', 'remote.origin.url']),
        gitOut(p, ['symbolic-ref', '-q', '--short', 'HEAD']),
        gitOut(p, ['log', '-1', '--format=%ct'])
      ])
      out.push({ path: p, name: basename(p), remoteUrl: remote.trim() || null, branch: branch.trim() || null, lastCommit: Number(last.trim()) || 0 })
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker))
  return out.sort((a, b) => b.lastCommit - a.lastCommit)
}

/** Raw bytes of `git <args>` (for binary blobs). */
function gitBuffer(cwd: string, args: string[]): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const child = spawn('git', args, { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' }, windowsHide: true })
    const out: Buffer[] = []
    child.stdout.on('data', (d) => out.push(d))
    child.on('error', () => resolve(null))
    child.on('close', (code) => resolve(code === 0 ? Buffer.concat(out) : null))
  })
}

export const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon'
}

/**
 * A file's content as a data URL, at a revision: a commit-ish, ':' for the index, or null for the
 * working tree. Returns null when the file does not exist there (added / deleted).
 */
export async function blobDataUrl(repo: string, rev: string | null, path: string): Promise<string | null> {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  const mime = IMAGE_TYPES[ext] ?? 'application/octet-stream'
  let buf: Buffer | null
  if (rev === null) {
    const { readFile } = await import('node:fs/promises')
    buf = await readFile(join(repo, path)).catch(() => null)
  } else buf = await gitBuffer(repo, ['show', `${rev === ':' ? '' : rev}:${path}`])
  return buf ? `data:${mime};base64,${buf.toString('base64')}` : null
}

export interface LfsLock {
  id: string
  path: string
  owner: string
  lockedAt: string
}

export interface LfsInfo {
  installed: boolean
  used: boolean // the repo tracks something with LFS
  patterns: string[]
  locks: LfsLock[]
  /** files checked out as pointers (content not downloaded) */
  missing: number
}

/** `git lfs track` output: "Listing tracked patterns\n    *.psd (.gitattributes)\n..." */
export function parseLfsTrack(out: string): string[] {
  return out
    .split('\n')
    .map((l) => /^\s+(\S.*?) \(.*\)$/.exec(l)?.[1])
    .filter((x): x is string => !!x && !x.startsWith('Listing'))
}

/** `git lfs locks --json`: [{ id, path, owner: { name }, locked_at }] */
export function parseLfsLocks(json: string): LfsLock[] {
  try {
    const list = JSON.parse(json) as { id: string; path: string; owner?: { name?: string }; locked_at?: string }[]
    return Array.isArray(list) ? list.map((l) => ({ id: String(l.id), path: l.path, owner: l.owner?.name ?? '', lockedAt: l.locked_at ?? '' })) : []
  } catch {
    return []
  }
}

/** LFS patterns from the repo's .gitattributes files (lines with filter=lfs). Read-only, unlike
 * `git lfs track`, which installs git-lfs hooks into the repo as a side effect. */
export function parseLfsAttributes(text: string, dir = ''): string[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && /\bfilter=lfs\b/.test(l))
    .map((l) => (dir ? `${dir}/${l.split(/\s+/)[0]}` : l.split(/\s+/)[0]))
}

export async function lfsInfo(repo: string): Promise<LfsInfo> {
  const installed = (await git(repo, ['lfs', 'version'])).ok
  const { readFile } = await import('node:fs/promises')
  const attrFiles = (await gitOut(repo, ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', '.gitattributes', '*/.gitattributes'])).split('\0').filter(Boolean)
  const patterns: string[] = []
  for (const f of attrFiles) {
    const text = await readFile(join(repo, f), 'utf8').catch(() => '')
    patterns.push(...parseLfsAttributes(text, f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : ''))
  }
  if (!installed || !patterns.length) return { installed, used: patterns.length > 0, patterns, locks: [], missing: 0 }
  const [files, locks] = await Promise.all([gitOut(repo, ['lfs', 'ls-files']), git(repo, ['lfs', 'locks', '--json'])])
  // ls-files marks downloaded objects with "*" and pointer-only ones with "-"
  const missing = files.split('\n').filter((l) => / - /.test(l)).length
  return { installed, used: true, patterns, locks: locks.ok ? parseLfsLocks(locks.out) : [], missing }
}

/**
 * Commits (all refs) touching a path that contains `q`, or adding/removing the text `q` (pickaxe).
 * Returns hashes; the graph dims everything else.
 */
export async function searchCommits(repo: string, kind: 'path' | 'code', q: string, limit = 3000): Promise<string[]> {
  if (!q.trim()) return []
  const args =
    kind === 'path'
      ? ['log', '--exclude=refs/stash', '--all', `-n${limit}`, '--format=%H', '--', `:(glob,icase)**/*${q.replace(/[*?[\]]/g, '')}*`, `:(glob,icase)**/*${q.replace(/[*?[\]]/g, '')}*/**`]
      : ['log', '--exclude=refs/stash', '--all', `-n${limit}`, '--format=%H', '-S', q]
  return (await gitOut(repo, args)).split('\n').filter(Boolean)
}

export type Worktree = WorktreeT

/** `git worktree list --porcelain`: blocks of "worktree <path>", "HEAD <sha>", "branch refs/heads/x" | "detached", flags. */
export function parseWorktrees(out: string): Omit<Worktree, 'dirty'>[] {
  return out
    .split(/\n\n+/)
    .map((block) => block.split('\n').filter(Boolean))
    .filter((lines) => lines[0]?.startsWith('worktree '))
    .map((lines, i) => {
      const get = (k: string): string | undefined => lines.find((l) => l === k || l.startsWith(`${k} `))
      return {
        path: get('worktree')!.slice(9),
        head: get('HEAD')?.slice(5) ?? null,
        branch: get('branch')?.slice(7).replace(/^refs\/heads\//, '') ?? null,
        main: i === 0,
        locked: !!get('locked'),
        prunable: !!get('prunable')
      }
    })
    .filter((w) => !w.path.endsWith('.git') || w.head) // skip a bare main entry
}

export async function worktrees(repo: string): Promise<Worktree[]> {
  const list = parseWorktrees(await gitOut(repo, ['worktree', 'list', '--porcelain']))
  return Promise.all(
    list.map(async (w) => ({
      ...w,
      dirty: w.prunable ? 0 : (await gitOut(w.path, ['status', '--porcelain'])).split('\n').filter(Boolean).length
    }))
  )
}
