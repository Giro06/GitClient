// Turn raw git stderr into something a person can act on.
import { Key } from './i18n'

export type ErrorAction = 'signin' | 'setUpstream' | 'pull' | 'commitOrStash' | 'openWorktree'

export interface ExplainedError {
  key: Key
  params?: Record<string, string>
  action?: ErrorAction
}

const RULES: { re: RegExp; key: Key; action?: ErrorAction; host?: boolean }[] = [
  // HTTPS without stored credentials (we disable terminal prompts).
  { re: /could not read (Username|Password) for '([^']+)'|terminal prompts disabled/i, key: 'errNoCredentials', action: 'signin', host: true },
  { re: /Authentication failed for|Invalid username or (password|token)|HTTP Basic: Access denied/i, key: 'errAuthFailed', action: 'signin' },
  { re: /Permission to .+ denied to|The requested URL returned error: 403/i, key: 'errNoPermission', action: 'signin' },
  { re: /Permission denied \(publickey\)/i, key: 'errSshKey' },
  { re: /Host key verification failed/i, key: 'errHostKey' },
  { re: /Repository not found|does not appear to be a git repository/i, key: 'errRepoNotFound', action: 'signin' },
  { re: /Could not resolve host|unable to access .*(Could not connect|Failed to connect|timed out)/i, key: 'errNetwork' },
  { re: /has no upstream branch|no tracking information/i, key: 'errNoUpstream', action: 'setUpstream' },
  { re: /\[rejected\]|non-fast-forward|fetch first|Updates were rejected/i, key: 'errRejected', action: 'pull' },
  { re: /Your local changes to the following files would be overwritten|Please commit your changes or stash them/i, key: 'errLocalChanges', action: 'commitOrStash' },
  { re: /untracked working tree files would be overwritten/i, key: 'errUntrackedOverwrite', action: 'commitOrStash' },
  { re: /Not possible to fast-forward|Diverging branches/i, key: 'errDiverged' },
  { re: /CONFLICT|Automatic merge failed|could not apply/i, key: 'errConflict' },
  { re: /index\.lock': File exists/i, key: 'errLocked' },
  { re: /No remote repository specified|No configured push destination|'origin' does not appear/i, key: 'errNoRemote' },
  { re: /Please tell me who you are|unable to auto-detect email address/i, key: 'errNoIdentity', action: 'signin' },
  { re: /is already (?:checked out|used by worktree) at '([^']+)'/i, key: 'errWorktreeBusy', action: 'openWorktree' }
]

export function explainGitError(stderr: string): ExplainedError | null {
  for (const r of RULES) {
    const m = r.re.exec(stderr)
    if (m) {
      const host = r.host ? (/https?:\/\/([^'/]+)/.exec(stderr)?.[1] ?? 'GitHub') : ''
      if (r.action === 'openWorktree') return { key: r.key, params: { path: m[1] }, action: r.action }
      return { key: r.key, params: host ? { host } : undefined, action: r.action }
    }
  }
  return null
}
