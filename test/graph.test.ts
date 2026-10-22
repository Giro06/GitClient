import { describe, expect, it } from 'vitest'
import type { Commit } from '../src/shared/types'
import { GraphRow, layout, WIP } from '../src/renderer/src/graph'

const c = (hash: string, ...parents: string[]): Commit => ({ hash, parents, author: 'A', email: '', date: 0, subject: hash })

/** Lanes leaving a row at the bottom must be exactly the lanes entering the next row at the top. */
function assertContinuity(rows: GraphRow[]): void {
  for (let i = 0; i < rows.length - 1; i++) {
    const bottom = new Set(rows[i].segs.filter((s) => s.y2 === 'bottom').map((s) => s.x2))
    const top = new Set(rows[i + 1].segs.filter((s) => s.y1 === 'top').map((s) => s.x1))
    expect([...top].sort(), `row ${i} -> ${i + 1}`).toEqual([...bottom].sort())
  }
}

describe('graph layout', () => {
  it('keeps a linear history in one lane', () => {
    const { rows, maxWidth } = layout([c('c', 'b'), c('b', 'a'), c('a')])
    expect(rows.map((r) => r.col)).toEqual([0, 0, 0])
    expect(maxWidth).toBe(1)
    expect(rows[2].segs.some((s) => s.y2 === 'bottom')).toBe(false) // root ends the lane
    assertContinuity(rows)
  })

  it('opens a second lane for a merge and closes it at the fork point', () => {
    // m merges f into main; f and b both come from a.
    const commits = [c('m', 'b', 'f'), c('f', 'a'), c('b', 'a'), c('a')]
    const { rows, maxWidth } = layout(commits)
    expect(maxWidth).toBe(2)
    expect(rows[0].col).toBe(0)
    expect(rows[1].col).toBe(1) // feature commit sits in the merge lane
    expect(rows[2].col).toBe(0)
    expect(rows[3].col).toBe(0)
    // a receives two converging lines
    expect(rows[3].segs.filter((s) => s.y2 === 'mid')).toHaveLength(2)
    assertContinuity(rows)
  })

  it('gives each branch tip its own lane and color', () => {
    const commits = [c('x', 'a'), c('y', 'a'), c('a')]
    const { rows } = layout(commits)
    expect(rows[0].col).not.toBe(rows[1].col)
    expect(rows[0].color).not.toBe(rows[1].color)
    assertContinuity(rows)
  })

  it('draws the WIP row dashed into HEAD', () => {
    const { rows } = layout([c(WIP, 'h'), c('h', 'a'), c('a')])
    expect(rows[0].segs.every((s) => s.dashed)).toBe(true)
    expect(rows[1].segs.find((s) => s.y1 === 'top')?.dashed).toBe(true)
    expect(rows[1].segs.find((s) => s.y1 === 'mid')?.dashed).toBeFalsy()
  })

  it('reuses freed lanes instead of growing forever', () => {
    // three sequential feature branches merged one after another
    const commits = [
      c('m3', 'm2', 'f3'), c('f3', 'm2'),
      c('m2', 'm1', 'f2'), c('f2', 'm1'),
      c('m1', 'a', 'f1'), c('f1', 'a'),
      c('a')
    ]
    const { maxWidth, rows } = layout(commits)
    expect(maxWidth).toBe(2)
    assertContinuity(rows)
  })

  it('handles octopus merges and parents outside the loaded window', () => {
    const { rows, maxWidth } = layout([c('o', 'p1', 'p2', 'p3'), c('p1'), c('p2'), c('p3', 'missing')])
    expect(maxWidth).toBe(3)
    expect(rows[0].segs.filter((s) => s.y1 === 'mid')).toHaveLength(3)
    assertContinuity(rows)
  })
})
