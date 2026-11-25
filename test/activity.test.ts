import { afterEach, describe, expect, it } from 'vitest'
import { activity, isLogged } from '../src/main/activity'
import { git } from '../src/main/git'
import { tempRepo } from './helpers'

let r: ReturnType<typeof tempRepo>
afterEach(() => r?.cleanup())

describe('activity log', () => {
  it.each([
    [['commit', '-F', '-'], true],
    [['push', '-u', 'origin', 'main'], true],
    [['-c', 'core.editor=true', 'rebase', '--continue'], true],
    [['status', '--porcelain=v2'], false],
    [['log', '--all'], false],
    [['-c', 'credential.interactive=false', 'credential', 'fill'], false],
    [['credential', 'approve'], false],
    [['config', 'user.name'], false],
    [['config', '--local', 'user.name', 'X'], true],
    [['stash', 'list'], false],
    [['stash', 'push', '-u'], true],
    [['remote'], false],
    [['remote', 'add', 'o', 'u'], true],
    [['worktree', 'list', '--porcelain'], false],
    [['branch', '--show-current'], false],
    [['branch', '-D', 'x'], true],
    [['lfs', 'locks', '--json'], false],
    [['lfs', 'lock', 'a.psd'], true]
  ])('%j -> %s', (args, expected) => expect(isLogged(args as string[])).toBe(expected))

  it('records what ran, its result and stderr, never stdin/stdout', async () => {
    r = tempRepo()
    r.write('a.txt', 'a\n')
    r.commit('init')
    await git(r.dir, ['commit', '-F', '-'], 'secret message that must not be logged')
    await git(r.dir, ['status'])
    const mine = activity().filter((e) => e.repo === r.dir)
    expect(mine.map((e) => e.args)).toEqual([['commit', '-F', '-']])
    expect(mine[0].ok).toBe(false) // nothing to commit
    expect(JSON.stringify(mine)).not.toContain('secret message')
  })

  it('does not show the --progress flag the app adds for its progress bar', async () => {
    r = tempRepo()
    r.write('a.txt', 'a\n')
    r.commit('one')
    await git(r.dir, ['push', '--progress', 'nowhere', 'main'])
    expect(activity().at(-1)!.args).toEqual(['push', 'nowhere', 'main'])
  })
})
