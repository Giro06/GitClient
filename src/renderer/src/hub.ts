// Merge local checkouts, recent repos and GitHub repos for the repo hub. Pure (unit tested).
import type { LocalRepo, Profile, RemoteRepo } from '../../shared/types'
import { normalizeRemote } from './profiles'

export interface HubEntry {
  key: string
  name: string
  local?: LocalRepo
  remote?: { repo: RemoteRepo; account: Profile }
  recent?: number // position in the recent list (0 = most recent)
}

/** Join local checkouts, recent repos and GitHub repos into one list; a GitHub repo already cloned shows once. */
export function mergeEntries(local: LocalRepo[], recent: string[], gh: { account: Profile; repos: RemoteRepo[] }[]): HubEntry[] {
  const byPath = new Map<string, HubEntry>()
  const byRemote = new Map<string, HubEntry>()
  for (const l of local) {
    const e: HubEntry = { key: l.path, name: l.name, local: l }
    byPath.set(l.path, e)
    if (l.remoteUrl) byRemote.set(normalizeRemote(l.remoteUrl), e)
  }
  recent.forEach((p, i) => {
    const e = byPath.get(p) ?? { key: p, name: p.split(/[\\/]/).pop() ?? p, local: { path: p, name: p.split(/[\\/]/).pop() ?? p, remoteUrl: null, branch: null, lastCommit: 0 } }
    e.recent = i
    byPath.set(p, e)
  })
  const out = [...byPath.values()]
  for (const { account, repos } of gh)
    for (const repo of repos) {
      const match = byRemote.get(normalizeRemote(repo.cloneUrl))
      if (match) match.remote ??= { repo, account }
      else if (!out.some((e) => e.remote?.repo.fullName === repo.fullName))
        out.push({ key: `gh:${repo.fullName}`, name: repo.name, remote: { repo, account } })
    }
  const time = (e: HubEntry): number => Math.max(e.local?.lastCommit ?? 0, e.remote ? Date.parse(e.remote.repo.pushedAt) / 1000 || 0 : 0)
  return out.sort((a, b) => (a.recent ?? 1e9) - (b.recent ?? 1e9) || Number(!!b.local) - Number(!!a.local) || time(b) - time(a))
}

