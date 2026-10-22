// Lane layout for the commit graph.
// Commits arrive in --date-order (children always before parents). We sweep top to bottom keeping
// `lanes`: lane i holds the hash of the commit that the line in that column is heading towards.
// Each row records the segments drawn within its own height: top edge (0) -> node (mid) -> bottom edge (1).

import type { Commit } from '../../shared/types'

export const PALETTE = [
  '#18b7d6',
  '#2f7cf6',
  '#a24df0',
  '#e040c8',
  '#f0417e',
  '#f05a4a',
  '#f39237',
  '#f2cc3d',
  '#8fdc4b',
  '#33d6a6'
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

export function layout(commits: Commit[]): { rows: GraphRow[]; maxWidth: number } {
  const lanes: (Lane | null)[] = []
  const rows: GraphRow[] = []
  let nextColor = 0
  let maxWidth = 1

  const freeLane = (avoid = -1): number => {
    for (let i = 0; i < lanes.length; i++) if (lanes[i] === null && i !== avoid) return i
    return lanes.length
  }

  for (const c of commits) {
    const segs: Seg[] = []
    let col = lanes.findIndex((l) => l?.hash === c.hash)
    let color: number
    if (col === -1) {
      col = freeLane()
      color = nextColor++ % PALETTE.length
    } else {
      color = lanes[col]!.color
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
      lanes[col] = { hash: c.parents[0], color, dashed }
      segs.push({ x1: col, y1: 'mid', x2: col, y2: 'bottom', color, dashed })
      for (const p of c.parents.slice(1)) {
        let k = lanes.findIndex((l) => l?.hash === p)
        let pc: number
        if (k === -1) {
          k = freeLane(col)
          pc = nextColor++ % PALETTE.length
          lanes[k] = { hash: p, color: pc, dashed: false }
        } else {
          pc = lanes[k]!.color
        }
        segs.push({ x1: col, y1: 'mid', x2: k, y2: 'bottom', color: pc })
      }
    }

    while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop()
    let width = Math.max(col + 1, lanes.length)
    for (const s of segs) width = Math.max(width, s.x1 + 1, s.x2 + 1)
    maxWidth = Math.max(maxWidth, width)
    rows.push({ col, color, segs, width })
  }
  return { rows, maxWidth }
}
