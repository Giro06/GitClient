import { afterEach, describe, expect, it } from 'vitest'
import type { Profile } from '../src/shared/types'
import { identity } from '../src/main/git'
import { applyProfileCommands, currentProfile, matchProfile, normalizeRemote } from '../src/renderer/src/profiles'
import { tempRepo } from './helpers'

const work: Profile = { id: 'w', label: 'Work', name: 'Giray', email: 'g@work.com', username: 'giray-work', sshKey: 'C:\\keys\\work', match: ['github.com/chef-games'], color: '#fff' }
const personal: Profile = { id: 'p', label: 'Personal', name: 'Giray', email: 'g@home.com', match: ['github.com'], color: '#000' }

describe('profiles', () => {
  it('normalizes ssh, https and scp-style remotes', () => {
    expect(normalizeRemote('git@github.com:Chef-Games/Repo.git')).toBe('github.com/chef-games/repo')
    expect(normalizeRemote('https://user@github.com/chef-games/repo/')).toBe('github.com/chef-games/repo')
    expect(normalizeRemote('ssh://git@github.com:22/chef-games/repo.git')).toBe('github.com:22/chef-games/repo')
  })

  it('picks the most specific matching profile', () => {
    expect(matchProfile([personal, work], 'git@github.com:chef-games/x.git')?.id).toBe('w')
    expect(matchProfile([personal, work], 'https://github.com/me/side-project')?.id).toBe('p')
    expect(matchProfile([work], 'https://gitlab.com/x/y')).toBeNull()
    expect(matchProfile([work], null)).toBeNull()
  })

  it('resolves the current profile by id, then by email', () => {
    expect(currentProfile([work, personal], { name: '', email: 'x', profile: 'p', remoteUrl: null })?.id).toBe('p')
    expect(currentProfile([work, personal], { name: '', email: 'G@WORK.com', profile: null, remoteUrl: null })?.id).toBe('w')
  })

  it('builds repo-local commands and unsets what a profile does not use', () => {
    const cmds = applyProfileCommands(personal)
    expect(cmds.every((c) => c[1] === '--local')).toBe(true)
    expect(cmds).toContainEqual(['config', '--local', '--unset-all', 'core.sshCommand'])
    expect(applyProfileCommands(work)).toContainEqual(['config', '--local', 'core.sshCommand', 'ssh -i "C:/keys/work" -o IdentitiesOnly=yes'])
  })
})

describe('profiles applied to a real repo', () => {
  let r: ReturnType<typeof tempRepo>
  afterEach(() => r.cleanup())

  it('switches identity back and forth without touching global config', async () => {
    r = tempRepo()
    r.sh('remote', 'add', 'origin', 'git@github.com:chef-games/game.git')
    const run = (p: Profile): void => {
      for (const args of applyProfileCommands(p)) {
        try {
          r.sh(...args)
        } catch {
          /* --unset-all on a missing key */
        }
      }
    }
    run(work)
    let id = await identity(r.dir)
    expect(id).toEqual({ name: 'Giray', email: 'g@work.com', profile: 'w', remoteUrl: 'git@github.com:chef-games/game.git' })
    expect(r.sh('config', '--local', 'credential.username').trim()).toBe('giray-work')
    run(personal)
    id = await identity(r.dir)
    expect(id.email).toBe('g@home.com')
    expect(() => r.sh('config', '--local', 'credential.username')).toThrow()
    expect(() => r.sh('config', '--local', 'core.sshCommand')).toThrow()
  })
})
