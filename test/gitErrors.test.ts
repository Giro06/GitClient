import { describe, expect, it } from 'vitest'
import { explainGitError } from '../src/renderer/src/gitErrors'

describe('explainGitError', () => {
  it.each([
    ["fatal: could not read Username for 'https://github.com': terminal prompts disabled", 'errNoCredentials', 'signin'],
    ["remote: Invalid username or token.\nfatal: Authentication failed for 'https://github.com/a/b.git/'", 'errAuthFailed', 'signin'],
    ['remote: Permission to a/b.git denied to someone.', 'errNoPermission', 'signin'],
    ['git@github.com: Permission denied (publickey).', 'errSshKey', undefined],
    ['remote: Repository not found.', 'errRepoNotFound', 'signin'],
    ['fatal: The current branch x has no upstream branch.', 'errNoUpstream', 'setUpstream'],
    [' ! [rejected]        main -> main (fetch first)', 'errRejected', 'pull'],
    ['error: Your local changes to the following files would be overwritten by merge:', 'errLocalChanges', 'commitOrStash'],
    ['fatal: Not possible to fast-forward, aborting.', 'errDiverged', undefined],
    ["fatal: Unable to create '/r/.git/index.lock': File exists.", 'errLocked', undefined],
    ["fatal: unable to access 'https://github.com/a/b/': Could not resolve host: github.com", 'errNetwork', undefined]
  ])('%s', (stderr, key, action) => {
    const e = explainGitError(stderr)
    expect(e?.key).toBe(key)
    expect(e?.action).toBe(action)
  })

  it('extracts the host for missing credentials', () => {
    expect(explainGitError("fatal: could not read Username for 'https://gitlab.com': terminal prompts disabled")?.params).toEqual({ host: 'gitlab.com' })
  })

  it('returns null for unknown output', () => {
    expect(explainGitError('something odd happened')).toBeNull()
  })
})

describe('worktree errors', () => {
  it('points at the worktree that has the branch', () => {
    const e = explainGitError("fatal: 'feature' is already used by worktree at '/Users/x/game-feature'")
    expect(e).toEqual({ key: 'errWorktreeBusy', params: { path: '/Users/x/game-feature' }, action: 'openWorktree' })
  })
})
