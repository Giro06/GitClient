// User-made branch folders in the sidebar. Purely visual and per repo (prefs): branches keep their
// names, so nothing changes for teammates. A folder is a path ("cpi" or "ads/cpi"), merged with the
// folders that branch names already make with "/". Pure (unit tested).
import type { Ref } from '../../shared/types'

export interface BranchFolders {
  /** ref kind + name ("head:cpi-voxel", "remote:origin/1.3.x_Nets") -> folder path */
  assign: Record<string, string>
  /** folders the user created, kept even while empty */
  folders: string[]
}

export const EMPTY_FOLDERS: BranchFolders = { assign: {}, folders: [] }

export const refKey = (r: Pick<Ref, 'kind' | 'name'>): string => `${r.kind}:${r.name}`

export function cleanFolder(path: string): string {
  return path
    .split('/')
    .map((p) => p.trim())
    .filter(Boolean)
    .join('/')
}

/**
 * Path a ref is shown at in the tree, from its name with `strip` leading parts removed
 * (1 for "origin/..."). A ref in a folder goes under it with its own name intact.
 */
export function displayPath(r: Ref, f: BranchFolders, strip = 0): string[] {
  const own = r.name.split('/').slice(strip)
  const folder = f.assign[refKey(r)]
  return folder ? [...folder.split('/'), own.join('/')] : own
}

export function moveToFolder(f: BranchFolders, refs: Ref[], folder: string | null): BranchFolders {
  const assign = { ...f.assign }
  const path = folder ? cleanFolder(folder) : ''
  for (const r of refs) {
    if (path) assign[refKey(r)] = path
    else delete assign[refKey(r)]
  }
  const folders = path && !f.folders.includes(path) ? [...f.folders, path] : f.folders
  return { assign, folders }
}

export function renameFolder(f: BranchFolders, from: string, to: string): BranchFolders {
  const dst = cleanFolder(to)
  if (!dst) return f
  const move = (p: string): string => (p === from ? dst : p.startsWith(`${from}/`) ? dst + p.slice(from.length) : p)
  const assign = Object.fromEntries(Object.entries(f.assign).map(([k, p]) => [k, move(p)]))
  return { assign, folders: [...new Set(f.folders.map(move))] }
}

/** Removes the folder (and folders inside it); its branches go back to the top. */
export function removeFolder(f: BranchFolders, path: string): BranchFolders {
  const inside = (p: string): boolean => p === path || p.startsWith(`${path}/`)
  return {
    assign: Object.fromEntries(Object.entries(f.assign).filter(([, p]) => !inside(p))),
    folders: f.folders.filter((p) => !inside(p))
  }
}

/** Folders that only exist because the user made them (not from "/" in a branch name). */
export function isUserFolder(f: BranchFolders, path: string): boolean {
  return f.folders.includes(path)
}

/**
 * "cpi", "cpi-voxel", "cpi_gummy", "cpi.v2" -> folder "cpi": every leading word shared by at least
 * `min` ungrouped, slash-free branches. Branches already in a folder or under "a/b" are left alone.
 */
export function groupByPrefix(f: BranchFolders, refs: Ref[], min = 2): BranchFolders {
  const free = refs.filter((r) => !f.assign[refKey(r)] && !r.name.includes('/'))
  const word = (name: string): string => /^[^-_.]+/.exec(name)![0]
  const byWord = new Map<string, Ref[]>()
  for (const r of free) byWord.set(word(r.name).toLowerCase(), [...(byWord.get(word(r.name).toLowerCase()) ?? []), r])
  let next = f
  for (const [w, list] of byWord) {
    // a lone "cpi" without "cpi-..." siblings is not a group; "main"-like single words never are
    if (list.length < min || !list.some((r) => r.name.length > w.length)) continue
    next = moveToFolder(next, list, w)
  }
  return next
}

/** Forget assignments of branches that no longer exist (deleted, renamed). */
export function prune(f: BranchFolders, refs: Ref[]): BranchFolders {
  const live = new Set(refs.map(refKey))
  const assign = Object.fromEntries(Object.entries(f.assign).filter(([k]) => live.has(k)))
  return Object.keys(assign).length === Object.keys(f.assign).length ? f : { assign, folders: f.folders }
}
