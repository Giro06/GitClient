// Which branch each commit "belongs" to, so lanes keep one stable, name-derived color and merged
// branches whose ref was deleted can still be labelled. Pure (unit tested).
import type { Commit, Ref } from '../../shared/types'
import { PALETTE } from './graph'

export type BranchKind = 'main' | 'local' | 'remote' | 'merged'

export interface BranchInfo {
  name: string
  kind: BranchKind
  color: number // palette index; 0 is reserved for the main line
  tip: string
}

export interface BranchMap {
  byCommit: Map<string, BranchInfo>
  /** Main line (first-parent chain of the trunk), drawn pinned to the leftmost lane. */
  mainChain: Set<string>
  /** Tips of merged branches that no longer have a ref: commit -> branch, for "ghost" labels. */
  ghosts: Map<string, BranchInfo>
}

const TRUNKS = ['main', 'master', 'develop', 'trunk']

/** Stable color for a branch name: same name -> same color, on every refresh and every machine. */
export function colorForName(name: string, paletteSize: number): number {
  let h = 2166136261
  for (const ch of name.replace(/^(origin|upstream)\//, '')) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  return 1 + ((h >>> 0) % (paletteSize - 1))
}

/** Branch name a merge commit message refers to, if it follows a known convention. */
export function mergedBranchName(subject: string): string | null {
  const patterns = [
    /^Merge pull request #\d+ from [^/\s]+\/(\S+)/,
    /^Merge remote-tracking branch '(?:[^/']+\/)?([^']+)'/,
    /^Merge branch '([^']+)'/,
    /^Merged? (?:in )?(?:origin\/)?(\S+) into /i,
    /^Merge (?:remote-tracking branch )?(?:origin\/)?([\w./-]+?)(?::|\s\(|$)/
  ]
  for (const re of patterns) {
    const m = re.exec(subject)
    if (m) return m[1]
  }
  return null
}

/** CSS color for a ref name: trunk gets the main color, everything else its name color. */
export function refColor(name: string, trunk: string | null): string {
  const short = name.replace(/^[^/]+\//, '')
  return PALETTE[name === trunk || short === trunk ? 0 : colorForName(name, PALETTE.length)]
}

export function trunkName(refs: Ref[], current: string | null): string | null {
  const locals = new Set(refs.filter((r) => r.kind === 'head').map((r) => r.name))
  return TRUNKS.find((n) => locals.has(n)) ?? TRUNKS.find((n) => refs.some((r) => r.kind === 'remote' && r.name.endsWith(`/${n}`))) ?? current
}

export function assignBranches(commits: Commit[], refs: Ref[], current: string | null, paletteSize: number): BranchMap {
  const index = new Map(commits.map((c, i) => [c.hash, i]))
  const byCommit = new Map<string, BranchInfo>()
  const ghosts = new Map<string, BranchInfo>()
  const mainChain = new Set<string>()

  const claim = (tip: string, info: BranchInfo, isMain = false): void => {
    let h: string | undefined = tip
    while (h && index.has(h) && !byCommit.has(h)) {
      byCommit.set(h, info)
      if (isMain) mainChain.add(h)
      h = commits[index.get(h)!].parents[0]
    }
  }

  // 1. trunk owns its whole first-parent history
  const trunk = trunkName(refs, current)
  const trunkRef = refs.find((r) => r.kind === 'head' && r.name === trunk) ?? refs.find((r) => r.kind === 'remote' && r.name.endsWith(`/${trunk}`))
  if (trunkRef) claim(trunkRef.hash, { name: trunk!, kind: 'main', color: 0, tip: trunkRef.hash }, true)

  // 2. other local branches, newest tip first; then remote-only branches
  const byRecency = (a: Ref, b: Ref): number => (index.get(a.hash) ?? 1e9) - (index.get(b.hash) ?? 1e9)
  const locals = refs.filter((r) => r.kind === 'head' && r.name !== trunk).sort(byRecency)
  const localNames = new Set(refs.filter((r) => r.kind === 'head').map((r) => r.name))
  const remotes = refs
    .filter((r) => r.kind === 'remote' && !localNames.has(r.name.split('/').slice(1).join('/')))
    .sort(byRecency)
  for (const r of [...locals, ...remotes]) claim(r.hash, { name: r.name, kind: r.kind === 'head' ? 'local' : 'remote', color: colorForName(r.name, paletteSize), tip: r.hash })

  // 3. second parents of merges: branches merged and deleted; name them from the merge message
  for (const c of commits) {
    for (const p of c.parents.slice(1)) {
      if (byCommit.has(p) || !index.has(p)) continue
      const parsed = mergedBranchName(c.subject)
      const name = parsed ?? `merged ${p.slice(0, 7)}`
      const info: BranchInfo = { name, kind: 'merged', color: colorForName(name, paletteSize), tip: p }
      claim(p, info)
      if (parsed) ghosts.set(p, info) // an unnamed label would only add noise
    }
  }

  // 4. anything left (detached commits, orphans) gets a color by its own hash
  for (const c of commits)
    if (!byCommit.has(c.hash)) claim(c.hash, { name: c.hash.slice(0, 7), kind: 'merged', color: colorForName(c.hash, paletteSize), tip: c.hash })

  return { byCommit, mainChain, ghosts }
}
