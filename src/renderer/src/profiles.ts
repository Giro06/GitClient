// Account profiles (work / personal ...): which git identity + credentials a repo uses.
import type { Identity, Profile } from '../../shared/types'

/** "git@github.com:org/repo.git" / "https://user@github.com/org/repo" -> "github.com/org/repo" */
export function normalizeRemote(url: string): string {
  return url
    .trim()
    .replace(/^[a-z+]+:\/\//i, '')
    .replace(/^[^@/]+@/, '')
    .replace(/^([^/:]+):(?!\d+\/)/, '$1/')
    .replace(/\.git$/, '')
    .replace(/\/+$/, '')
    .toLowerCase()
}

export function matchProfile(profiles: Profile[], remoteUrl: string | null): Profile | null {
  if (!remoteUrl) return null
  const remote = normalizeRemote(remoteUrl)
  let best: { p: Profile; len: number } | null = null
  for (const p of profiles)
    for (const m of p.match) {
      const needle = normalizeRemote(m)
      if (needle && remote.includes(needle) && (!best || needle.length > best.len)) best = { p, len: needle.length }
    }
  return best?.p ?? null
}

/** The profile a repo is currently on: explicit gitclient.profile first, else matching email. */
export function currentProfile(profiles: Profile[], id: Identity): Profile | null {
  return profiles.find((p) => p.id === id.profile) ?? profiles.find((p) => p.email.toLowerCase() === id.email.toLowerCase()) ?? null
}

function sshCommand(key: string): string {
  return `ssh -i "${key.replace(/\\/g, '/')}" -o IdentitiesOnly=yes`
}

/** git commands (args) that switch a repo to `p`. Everything is repo-local; global config is untouched. */
export function applyProfileCommands(p: Profile): string[][] {
  const cmds: string[][] = [
    ['config', '--local', 'user.name', p.name],
    ['config', '--local', 'user.email', p.email],
    ['config', '--local', 'gitclient.profile', p.id]
  ]
  cmds.push(p.username ? ['config', '--local', 'credential.username', p.username] : ['config', '--local', '--unset-all', 'credential.username'])
  cmds.push(p.sshKey ? ['config', '--local', 'core.sshCommand', sshCommand(p.sshKey)] : ['config', '--local', '--unset-all', 'core.sshCommand'])
  return cmds
}

export const PROFILE_COLORS = ['#18b7d6', '#f39237', '#a24df0', '#8fdc4b', '#f0417e', '#2f7cf6']
