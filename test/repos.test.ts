import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { afterAll, describe, expect, it } from 'vitest'
import type { Profile, RemoteRepo } from '../src/shared/types'
import { describeRepos, findRepos } from '../src/main/git'
import { mergeEntries } from '../src/renderer/src/hub'

const root = mkdtempSync(join(tmpdir(), 'gitclient-scan-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))
const repo = (rel: string, remote?: string): string => {
  const dir = join(root, rel)
  mkdirSync(dir, { recursive: true })
  execFileSync('git', ['init', '-q', '-b', 'main', dir])
  if (remote) execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', remote])
  return dir
}

describe('finding repositories on disk', () => {
  const a = repo('Games/Alpha', 'git@github.com:chef/alpha.git')
  const b = repo('Games/Studio/Beta')
  repo('Games/Alpha/Packages/Inner') // inside a repo: not reported separately
  repo('web/node_modules/dep') // skipped folder
  repo('.hidden/secret') // hidden folders skipped
  repo('very/deep/folder/tree/here/repo') // deeper than the limit
  // a worktree-style checkout has a .git *file*
  mkdirSync(join(root, 'Games/Worktree'), { recursive: true })
  writeFileSync(join(root, 'Games/Worktree/.git'), 'gitdir: /elsewhere\n')

  it('walks the roots, skipping noise and nested repos', async () => {
    const found = await findRepos([root, join(root, 'missing-root')])
    expect(found).toEqual([a, b, join(root, 'Games/Worktree')].sort())
  })

  it('describes each repo', async () => {
    execFileSync('git', ['-C', a, '-c', 'user.name=T', '-c', 'user.email=t@x', 'commit', '-q', '--allow-empty', '-m', 'x'])
    const [first, second] = await describeRepos([b, a])
    expect(first).toMatchObject({ path: a, name: 'Alpha', remoteUrl: 'git@github.com:chef/alpha.git', branch: 'main' })
    expect(first.lastCommit).toBeGreaterThan(0)
    expect(second).toMatchObject({ path: b, name: 'Beta', remoteUrl: null, lastCommit: 0 })
  })
})

describe('repo hub list', () => {
  const acc: Profile = { id: 'p', label: 'Work', name: 'G', email: 'g@x', githubLogin: 'chef', match: [], color: '#fff' }
  const remote = (name: string): RemoteRepo => ({
    fullName: `chef/${name}`, owner: 'chef', name, private: false, fork: false, archived: false, description: '', pushedAt: '2026-10-01T00:00:00Z',
    cloneUrl: `https://github.com/chef/${name}.git`, sshUrl: `git@github.com:chef/${name}.git`
  })
  it('shows a cloned GitHub repo once (as the local checkout), recent first, then other local, then GitHub-only', () => {
    const list = mergeEntries(
      [
        { path: '/r/alpha', name: 'alpha', remoteUrl: 'git@github.com:chef/alpha.git', branch: 'main', lastCommit: 100 },
        { path: '/r/beta', name: 'beta', remoteUrl: null, branch: 'dev', lastCommit: 200 }
      ],
      ['/r/alpha', '/r/elsewhere'],
      [{ account: acc, repos: [remote('alpha'), remote('gamma')] }]
    )
    expect(list.map((e) => e.key)).toEqual(['/r/alpha', '/r/elsewhere', '/r/beta', 'gh:chef/gamma'])
    expect(list[0].remote?.repo.fullName).toBe('chef/alpha')
    expect(list[3].local).toBeUndefined()
  })
})
