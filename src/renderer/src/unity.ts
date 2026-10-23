// Unity pairs every asset with a .meta file; showing them as one row halves the noise in file lists.
import type { StatusFile } from '../../shared/types'

/** Fold `X.meta` into `X` when both changed. A .meta whose asset did not change keeps its own row. */
export function groupMeta(files: StatusFile[]): StatusFile[] {
  const byPath = new Map(files.map((f) => [f.path, f]))
  const folded = new Set<string>()
  const out: StatusFile[] = []
  for (const f of files) {
    if (f.path.endsWith('.meta') && byPath.has(f.path.slice(0, -5))) {
      folded.add(f.path)
      continue
    }
    const meta = byPath.get(`${f.path}.meta`)
    out.push(meta ? { ...f, meta } : f)
  }
  return out
}

/** Paths a row stands for (the asset and, when folded in, its .meta). */
export const rowPaths = (f: StatusFile): string[] => (f.meta ? [f.path, f.meta.path] : [f.path])

export const hasMeta = (files: StatusFile[]): boolean => files.some((f) => f.path.endsWith('.meta'))
