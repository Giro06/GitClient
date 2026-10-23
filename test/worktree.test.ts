import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseWorktrees, snapshot } from '../src/main/git'
import { tempRepo } from './helpers'

let r: ReturnType<typeof tempRepo>
let extra: string
afterEach(() => {
  r?.cleanup()
  if (extra) rmSync(extra, { recursive: true, force: true })
})

describe('worktrees', () => {
  it('parses porcelain output', () => {
    const out = 'worktree /a/main\nHEAD 111\nbranch refs/heads/main\n\nworktree /a/feat\nHEAD 222\nbranch refs/heads/feature/x\nlocked\n\nworktree /a/gone\nHEAD 333\ndetached\nprunable gitdir file points to non-existent location\n'
    expect(parseWorktrees(out)).toEqual([
      { path: '/a/main', head: '111', branch: 'main', main: true, locked: false, prunable: false },
      { path: '/a/feat', head: '222', branch: 'feature/x', main: false, locked: true, prunable: false },
      { path: '/a/gone', head: '333', branch: null, main: false, locked: false, prunable: true }
    ])
  })

  it('lists worktrees with their branch and changes in the snapshot (only when there are several)', async () => {
    r = tempRepo()
    r.write('a.txt', 'a\n')
    r.commit('init')
    expect((await snapshot(r.dir)).worktrees).toEqual([])
    extra = join(mkdtempSync(join(tmpdir(), 'gitclient-wt-')), 'agent-1')
    r.sh('worktree', 'add', '-q', '-b', 'agent/task-1', extra)
    const { writeFileSync } = await import('node:fs')
    writeFileSync(join(extra, 'new.txt'), 'n\n')
    const wts = (await snapshot(r.dir)).worktrees
    expect(wts.map((w) => [w.branch, w.main, w.dirty])).toEqual([
      ['main', true, 0],
      ['agent/task-1', false, 1]
    ])
  })
})
