// Clone a GitHub repo with a given account's credentials and apply that account to the new checkout.
import type { GitResult, Profile, RemoteRepo } from '../../shared/types'
import { api } from './api'
import { applyProfile } from './components/Profiles'
import { applyProfileCommands } from './profiles'

export async function cloneWithAccount(r: RemoteRepo, account: Profile, dir: string): Promise<GitResult & { path?: string; existed?: boolean }> {
  const url = account.sshKey ? r.sshUrl : r.cloneUrl
  // Credentials must be right for the clone itself, before the repo's local config exists.
  const cfg = applyProfileCommands(account)
    .filter((a) => !a.includes('--unset-all') && (a[2] === 'credential.username' || a[2] === 'core.sshCommand'))
    .map((a) => `${a[2]}=${a[3]}`)
  const res = await api.clone(url, dir, cfg)
  if (res.ok && res.path) await applyProfile(res.path, account)
  return res
}
