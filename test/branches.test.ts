import { describe, expect, it } from 'vitest'
import type { Commit, Ref } from '../src/shared/types'
import { assignBranches, colorForName, mergedBranchName, trunkName } from '../src/renderer/src/branches'
import { GraphRow, layout, PALETTE } from '../src/renderer/src/graph'

const c = (hash: string, parents: string[] = [], subject = hash): Commit => ({ hash, parents, author: 'A', email: '', date: 0, subject })
const head = (name: string, hash: string, isCurrent = false): Ref => ({ name, fullName: `refs/heads/${name}`, kind: 'head', hash, isCurrent })
const remote = (name: string, hash: string): Ref => ({ name, fullName: `refs/remotes/${name}`, kind: 'remote', hash })

function continuity(rows: GraphRow[]): void {
  for (let i = 0; i < rows.length - 1; i++) {
    const bottom = [...new Set(rows[i].segs.filter((s) => s.y2 === 'bottom').map((s) => s.x2))].sort()
    const top = [...new Set(rows[i + 1].segs.filter((s) => s.y1 === 'top').map((s) => s.x1))].sort()
    expect(top, `row ${i}`).toEqual(bottom)
  }
}

describe('branch naming', () => {
  it.each([
    ["Merge branch 'feature/inv' into main", 'feature/inv'],
    ["Merge branch 'hotfix'", 'hotfix'],
    ['Merge pull request #12 from chefgamestudio/feature/shop', 'feature/shop'],
    ["Merge remote-tracking branch 'origin/develop'", 'develop'],
    ['Merge des_mustafa: L24-L50 longer filler detours', 'des_mustafa'],
    ["Merge origin/art_toygar (Toygar's main sync)", 'art_toygar'],
    ['Merge origin/main into des_mustafa', 'main'],
    ['Fix camera', null]
  ])('%s', (subject, name) => expect(mergedBranchName(subject)).toBe(name))

  it('gives stable, non-trunk colors per name', () => {
    expect(colorForName('feature/a', PALETTE.length)).toBe(colorForName('feature/a', PALETTE.length))
    expect(colorForName('origin/feature/a', PALETTE.length)).toBe(colorForName('feature/a', PALETTE.length))
    for (const n of ['a', 'b', 'feature/x', 'hotfix/y', 'release']) expect(colorForName(n, PALETTE.length)).toBeGreaterThan(0)
  })

  it('picks the trunk: main > master > develop > current', () => {
    expect(trunkName([head('dev', 'x'), head('master', 'y')], 'dev')).toBe('master')
    expect(trunkName([head('work', 'x')], 'work')).toBe('work')
    expect(trunkName([head('work', 'x'), remote('origin/main', 'y')], 'work')).toBe('main')
  })
})

describe('assignBranches', () => {
  // m2 merges deleted branch f (f2,f1) into main; feature g still has a ref
  const commits = [
    c('g1', ['m2']),
    c('m2', ['m1', 'f2'], "Merge branch 'feature/old' into main"),
    c('f2', ['f1']),
    c('m1', ['f1']),
    c('f1', ['m0']),
    c('m0')
  ]
  const refs = [head('main', 'm2', true), head('feature/g', 'g1')]
  const b = assignBranches(commits, refs, 'main', PALETTE.length)

  it('claims the trunk first-parent chain as main', () => {
    expect([...b.mainChain]).toEqual(['m2', 'm1', 'f1', 'm0'])
    expect(b.byCommit.get('m1')).toMatchObject({ name: 'main', kind: 'main', color: 0 })
  })

  it('names merged branches from the merge message and marks their tip as a ghost', () => {
    expect(b.byCommit.get('f2')).toMatchObject({ name: 'feature/old', kind: 'merged' })
    expect(b.ghosts.get('f2')?.name).toBe('feature/old')
  })

  it('does not invent ghost labels for merges it cannot name', () => {
    const cs = [c('m', ['a', 'x'], 'merge: tweaks'), c('x', ['a']), c('a')]
    const bm = assignBranches(cs, [head('main', 'm')], 'main', PALETTE.length)
    expect(bm.ghosts.size).toBe(0)
    expect(bm.byCommit.get('x')?.kind).toBe('merged')
  })

  it('keeps live branches on their own color', () => {
    expect(b.byCommit.get('g1')).toMatchObject({ name: 'feature/g', kind: 'local', color: colorForName('feature/g', PALETTE.length) })
  })

  it('lays the trunk out in lane 0 with continuous lanes', () => {
    const { rows } = layout(commits, { pinned: b.mainChain, colorOf: (h) => b.byCommit.get(h)?.color })
    expect(rows.map((r) => r.col)).toEqual([1, 0, 1, 0, 0, 0])
    expect(rows[1].color).toBe(0)
    continuity(rows)
  })

  it('never puts a non-trunk commit in lane 0, even above the trunk tip', () => {
    const cs = [c('x2', ['x1']), c('x1', ['t2']), c('t2', ['t1']), c('t1')]
    const bm = assignBranches(cs, [head('main', 't2'), head('x', 'x2', true)], 'x', PALETTE.length)
    const { rows } = layout(cs, { pinned: bm.mainChain, colorOf: (h) => bm.byCommit.get(h)?.color })
    expect(rows.map((r) => r.col)).toEqual([1, 1, 0, 0])
    continuity(rows)
  })

  it('handles trunk merged into a feature (second parent on trunk)', () => {
    const cs = [c('fm', ['f1', 't2'], "Merge branch 'main' into feat"), c('t3', ['t2']), c('f1', ['t1']), c('t2', ['t1']), c('t1')]
    const bm = assignBranches(cs, [head('main', 't3'), head('feat', 'fm', true)], 'feat', PALETTE.length)
    const { rows } = layout(cs, { pinned: bm.mainChain, colorOf: (h) => bm.byCommit.get(h)?.color })
    expect(rows.find((_, i) => cs[i].hash === 't3')!.col).toBe(0)
    expect(rows.find((_, i) => cs[i].hash === 'fm')!.col).not.toBe(0)
    continuity(rows)
  })
})
