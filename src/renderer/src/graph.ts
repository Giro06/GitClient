// Lane layout for the commit graph.
// Commits arrive in --date-order (children always before parents). We sweep top to bottom keeping
// `lanes`: lane i holds the hash of the commit that the line in that column is heading towards.
// Each row records the segments drawn within its own height: top edge (0) -> node (mid) -> bottom edge (1).
// Optional: a pinned main line that always occupies lane 0, and per-commit colors (see branches.ts).

import type { Commit } from '../../shared/types'

// Index 0 is the main line; the rest are handed out per branch name.
export const PALETTE = [
  '#18b7d6',
  '#f0417e',
  '#a24df0',
  '#8fdc4b',
  '#f39237',
  '#2f7cf6',
  '#f2cc3d',
  '#e040c8',
  '#33d6a6',
  '#f05a4a',
  '#7c8cff',
  '#c6e04a'
]

export type Y = 'top' | 'mid' | 'bottom'

export interface Seg {
  x1: number
  y1: Y
  x2: number
  y2: Y
  color: number
  dashed?: boolean
}

export interface GraphRow {
  col: number
  color: number
  segs: Seg[]
  width: number // lanes used by this row
}

interface Lane {
  hash: string
  color: number
  dashed: boolean
}

export const WIP = '__WIP__'

export interface LayoutOptions {
  /** Commits drawn in lane 0 (the trunk's first-parent chain). Lane 0 is never used for anything else. */
  pinned?: Set<string>
  /** Color for a commit's branch; lanes take the color of the commit they lead to. */
  colorOf?: (hash: string) => number | undefined
}

export function layout(commits: Commit[], opts: LayoutOptions = {}): { rows: GraphRow[]; maxWidth: number } {
  const pinned = opts.pinned?.size ? opts.pinned : null
  const lanes: (Lane | null)[] = pinned ? [null] : []
  const rows: GraphRow[] = []
  let nextColor = 0
  let maxWidth = 1
  const colorFor = (hash: string): number => opts.colorOf?.(hash) ?? nextColor++ % PALETTE.length

  // Trunk commits in drawing order; lane 0 may only ever head to the next one of these.
  const trunk = pinned ? commits.filter((c) => pinned.has(c.hash)).map((c) => c.hash) : []
  let trunkPos = 0
  const canUseLane0 = (hash: string): boolean => !!pinned && (lanes[0]?.hash === hash || (!lanes[0] && trunk[trunkPos] === hash))

  const freeLane = (avoid = -1): number => {
    for (let i = pinned ? 1 : 0; i < lanes.length; i++) if (lanes[i] === null && i !== avoid) return i
    return lanes.length
  }
  const findLane = (hash: string): number => lanes.findIndex((l, i) => l?.hash === hash && !(pinned && i === 0))

  for (const c of commits) {
    const segs: Seg[] = []
    const isPinned = !!pinned?.has(c.hash)
    let col: number
    let color: number
    if (isPinned) {
      col = 0
      trunkPos++
      color = colorFor(c.hash)
    } else {
      col = findLane(c.hash)
      if (col === -1) {
        col = freeLane()
        color = colorFor(c.hash)
      } else {
        // nodes take their own branch color; with no branch info, the lane's
        color = opts.colorOf ? colorFor(c.hash) : lanes[col]!.color
      }
    }

    // Lines entering from above: converging children and pass-through lanes.
    for (let j = 0; j < lanes.length; j++) {
      const l = lanes[j]
      if (!l) continue
      if (l.hash === c.hash) {
        segs.push({ x1: j, y1: 'top', x2: col, y2: 'mid', color: l.color, dashed: l.dashed })
        if (j !== col) lanes[j] = null
      } else {
        segs.push({ x1: j, y1: 'top', x2: j, y2: 'bottom', color: l.color, dashed: l.dashed })
      }
    }

    const dashed = c.hash === WIP
    if (c.parents.length === 0) {
      lanes[col] = null
    } else {
      // The line towards the first parent keeps this commit's color until it reaches the parent.
      lanes[col] = { hash: c.parents[0], color, dashed }
      segs.push({ x1: col, y1: 'mid', x2: col, y2: 'bottom', color, dashed })
      for (const p of c.parents.slice(1)) {
        let k: number
        let pc: number
        if (canUseLane0(p)) {
          k = 0
          if (!lanes[0]) lanes[0] = { hash: p, color: colorFor(p), dashed: false }
          pc = lanes[0].color
        } else {
          k = findLane(p)
          if (k === -1) {
            k = freeLane(col)
            pc = colorFor(p)
            lanes[k] = { hash: p, color: pc, dashed: false }
          } else {
            pc = lanes[k]!.color
          }
        }
        segs.push({ x1: col, y1: 'mid', x2: k, y2: 'bottom', color: pc })
      }
    }

    while (lanes.length > (pinned ? 1 : 0) && lanes[lanes.length - 1] === null) lanes.pop()
    let width = Math.max(col + 1, lanes.length)
    for (const s of segs) width = Math.max(width, s.x1 + 1, s.x2 + 1)
    maxWidth = Math.max(maxWidth, width)
    rows.push({ col, color, segs, width })
  }
  return { rows, maxWidth }
}
