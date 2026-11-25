// Types shared by main, preload and renderer.

export interface Commit {
  hash: string
  parents: string[]
  author: string
  email: string
  date: number // unix seconds
  subject: string
}

export type RefKind = 'head' | 'remote' | 'tag'

export interface Ref {
  name: string // short name: "main", "origin/main", "v1.0"
  fullName: string // "refs/heads/main"
  kind: RefKind
  hash: string // commit the ref points to (peeled for annotated tags)
  upstream?: string
  ahead?: number
  behind?: number
  isCurrent?: boolean
}

export interface Stash {
  index: number
  ref: string // "stash@{0}"
  hash: string
  message: string
}

export type FileState = 'M' | 'A' | 'D' | 'R' | 'C' | 'U' | '?' | 'T'

export interface StatusFile {
  path: string
  origPath?: string
  state: FileState
  /** line counts when known (commit details); undefined for binary files */
  added?: number
  removed?: number
  /** Unity: the asset's .meta change, folded into the asset's row (renderer only) */
  meta?: StatusFile
}

export type RepoOp = 'merge' | 'rebase' | 'cherry-pick' | 'revert' | null

export interface RepoStatus {
  branch: string | null // null = detached
  head: string | null // null = unborn
  upstream?: string
  ahead: number
  behind: number
  staged: StatusFile[]
  unstaged: StatusFile[] // includes untracked ('?')
  conflicted: StatusFile[]
  op: RepoOp
}

export interface Settings {
  githubClientId: string
  /** extra folders to look for repositories in (besides the usual ones in the home folder) */
  scanRoots?: string[]
}

export interface ActivityEntry {
  id: number
  at: number // ms timestamp
  ms: number // duration
  repo: string
  args: string[]
  ok: boolean
  err: string
}

export interface Worktree {
  path: string
  head: string | null
  branch: string | null
  main: boolean
  locked: boolean
  prunable: boolean
  dirty: number
}

export interface LfsLock {
  id: string
  path: string
  owner: string
  lockedAt: string
}

export interface LfsInfo {
  installed: boolean
  used: boolean
  patterns: string[]
  locks: LfsLock[]
  missing: number
}

export interface LocalRepo {
  path: string
  name: string
  remoteUrl: string | null
  branch: string | null
  lastCommit: number
}

export interface DeviceLogin {
  userCode: string
  verificationUri: string
  deviceCode: string
  interval: number
  expiresIn: number
}

export interface GitHubAccount {
  login: string
  name: string
  email: string
  orgs: string[]
}

export interface RemoteRepo {
  fullName: string
  owner: string
  name: string
  private: boolean
  fork: boolean
  archived: boolean
  description: string
  pushedAt: string
  cloneUrl: string
  sshUrl: string
}

export type CiState = 'success' | 'failure' | 'pending' | null

export interface PullRequest {
  number: number
  title: string
  author: string
  head: string
  headSha: string
  headRepo: string | null
  base: string
  draft: boolean
  url: string
  updatedAt: string
  ci: CiState
}

/** Why the repo's GitHub remote is not reachable, as far as the signed-in accounts can tell. */
export type AccessDiagnosis =
  | { kind: 'oauth-restricted'; org: string; login: string; url: string }
  | { kind: 'sso-required'; login: string; url: string }
  | { kind: 'wrong-account'; login: string } // another signed-in account can see the repo
  | { kind: 'no-access' }
  | { kind: 'unknown' }

export interface Identity {
  name: string
  email: string
  profile: string | null // gitclient.profile in local config
  remoteUrl: string | null // first remote, used to suggest a profile
}

/** A git identity + credentials selector (work / personal ...). Stored only in the app's userData. */
export interface Profile {
  id: string
  label: string
  name: string
  email: string
  /** HTTPS: username the credential helper should use (keeps separate keychain entries per account). */
  username?: string
  /** Set when the account was signed in through GitHub; its token lives in git's credential helper. */
  githubLogin?: string
  /** SSH: private key used for this account (core.sshCommand). */
  sshKey?: string
  /** Remote URL substrings that select this profile automatically, e.g. "github.com/chef-games". */
  match: string[]
  color: string
}

export interface RepoSnapshot {
  path: string
  name: string
  commits: Commit[]
  refs: Ref[]
  stashes: Stash[]
  status: RepoStatus
  identity: Identity
  remotes: string[]
  /** all working trees of the repo (main first); only listed when there is more than one */
  worktrees: Worktree[]
}

export interface CommitDetail {
  hash: string
  message: string
  author: string
  email: string
  date: number
  committer: string
  commitDate: number
  parents: string[]
  files: StatusFile[]
}

export interface FileHistoryEntry {
  hash: string
  parents: string[]
  author: string
  date: number
  subject: string
  path: string // file path in this commit (follows renames)
  state: FileState
}

export interface BlameLine {
  hash: string
  author: string
  date: number
  summary: string
  line: number // 1-based line number in the blamed revision
  origLine: number
  origPath: string
  text: string
}

export type DiffSource =
  | { kind: 'unstaged'; path: string; untracked?: boolean }
  | { kind: 'staged'; path: string }
  | { kind: 'commit'; hash: string; parent?: string; path: string }
  /** a commit against the working directory */
  | { kind: 'worktree'; hash: string; path: string }
  /** between two commits (from -> to) */
  | { kind: 'range'; from: string; to: string; path: string }

export interface DiffOptions {
  ignoreWhitespace?: boolean
}

/** Branches hidden from the graph, or the only ones shown (solo). Full ref names. */
export interface GraphFilter {
  hidden: string[]
  solo: string[]
}

export type RebaseAction = 'pick' | 'reword' | 'squash' | 'fixup' | 'drop'

export interface RebaseStep {
  action: RebaseAction
  hash: string
  /** new message for 'reword' */
  message?: string
}

export interface GitResult {
  ok: boolean
  out: string
  err: string
}

export interface Api {
  openRepoDialog(): Promise<string | null>
  pickDirectory(): Promise<string | null>
  recentRepos(): Promise<string[]>
  /** Repositories found on this computer (cached; `rescan` walks the folders again). */
  localRepos(rescan?: boolean): Promise<{ repos: LocalRepo[]; roots: string[] }>
  removeRecent(path: string): Promise<void>
  snapshot(repo: string, filter?: GraphFilter): Promise<RepoSnapshot>
  commitDetail(repo: string, hash: string): Promise<CommitDetail>
  diff(repo: string, src: DiffSource, opts?: DiffOptions): Promise<string>
  /** Files changed between `from` and `to` (null = working directory). */
  changedFiles(repo: string, from: string, to: string | null): Promise<StatusFile[]>
  /** Commits that `git rebase -i onto` would replay, oldest first. */
  rebaseTodo(repo: string, onto: string, branch?: string): Promise<Commit[]>
  rebaseInteractive(repo: string, onto: string, steps: RebaseStep[]): Promise<GitResult>
  showInFolder(repo: string, path: string): void
  zoom(step: 1 | -1 | 0): void
  fileHistory(repo: string, path: string): Promise<FileHistoryEntry[]>
  /** file content as a data URL at a revision (':' = index, null = working tree); null if absent */
  blob(repo: string, rev: string | null, path: string): Promise<string | null>
  lfs(repo: string): Promise<LfsInfo>
  /** hashes of commits touching a path containing q, or adding/removing the text q */
  searchCommits(repo: string, kind: 'path' | 'code', q: string): Promise<string[]>
  activity(): Promise<ActivityEntry[]>
  onActivity(cb: (e: ActivityEntry) => void): () => void
  /** Latest progress line of a running fetch/pull/push (null when it ends). */
  onGitProgress(cb: (repo: string, progress: string | null) => void): () => void
  blame(repo: string, path: string, rev?: string): Promise<BlameLine[]>
  /** Run an arbitrary git command (args array, never a shell string). */
  git(repo: string, args: string[], input?: string): Promise<GitResult>
  applyPatch(repo: string, patch: string, opts: { cached: boolean; reverse: boolean }): Promise<GitResult>
  /** configArgs: extra `-c key=value` pairs (account credentials) used for the clone itself. */
  clone(url: string, dir: string, configArgs?: string[]): Promise<GitResult & { path?: string; existed?: boolean }>
  init(dir: string): Promise<GitResult>
  appendIgnore(repo: string, pattern: string): Promise<void>
  watch(repo: string): void
  unwatch(repo: string): void
  onRepoChanged(cb: (repo: string) => void): () => void
  setLang(lang: string): void
  loadProfiles(): Promise<Profile[]>
  saveProfiles(p: Profile[]): Promise<void>
  pickFile(): Promise<string | null>
  getSettings(): Promise<Settings>
  setSettings(s: Partial<Settings>): Promise<Settings>
  github: {
    /** Starts the device flow and opens the browser; the user types `userCode` there. */
    start(): Promise<{ ok: true; login: DeviceLogin } | { ok: false; error: string }>
    /** Resolves once the user approved in the browser; the token is stored in git's credential helper. */
    wait(deviceCode: string): Promise<{ ok: true; account: GitHubAccount } | { ok: false; error: string }>
    cancel(): void
    logout(login: string): Promise<void>
    hasCredential(login: string): Promise<boolean>
    diagnose(repo: string): Promise<AccessDiagnosis>
    /** Open PRs of the repo's GitHub remote, using whichever signed-in account can see it. */
    pulls(repo: string): Promise<{ ok: true; prs: PullRequest[]; owner: string; name: string } | { ok: false; error: string }>
    createPull(repo: string, pr: { title: string; body: string; head: string; base: string; draft: boolean }): Promise<{ ok: true; number: number; url: string } | { ok: false; error: string }>
    /** Repos visible to a signed-in login, plus the orgs it belongs to. */
    repos(login: string): Promise<{ ok: true; repos: RemoteRepo[]; orgs: string[] } | { ok: false; error: string }>
  }
  claudeCommitMessage(repo: string): Promise<GitResult>
  /** Headless `claude -p <prompt>` in the repo with `input` on stdin. */
  claudeRun(repo: string, prompt: string, input: string): Promise<GitResult>
  readFile(repo: string, path: string): Promise<string>
  writeFile(repo: string, path: string, content: string): Promise<void>
  pty: {
    spawn(id: string, cwd: string, cols: number, rows: number, command?: string): void
    write(id: string, data: string): void
    resize(id: string, cols: number, rows: number): void
    kill(id: string): void
    onData(cb: (id: string, data: string) => void): () => void
    onExit(cb: (id: string) => void): () => void
  }
  platform: string
  /** UI state that must survive restarts and dev-server port changes (stored in userData, not localStorage). */
  prefs: {
    all(): Record<string, unknown>
    set(key: string, value: unknown): void
  }
}
