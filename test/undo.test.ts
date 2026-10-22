import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { git as runGit } from '../src/main/git'
import { backupBeforeDiscard, captureState, restoreDiscard, restoreState, sameState, undoKindFor } from '../src/renderer/src/undo'
import { tempRepo } from './helpers'

let r: ReturnType<typeof tempRepo>
afterEach(() => r?.cleanup())

const setup = (): ReturnType<typeof tempRepo> => {
  r = tempRepo()
  r.write('a.txt', '1\n')
  r.commit('first')
  return r
}
const g = (args: string[], input?: string) => runGit(r.dir, args, input)

describe('undo / redo', () => {
  it('classifies commands', () => {
    expect(undoKindFor(['commit', '-F', '-'])).toBe('commit')
    expect(undoKindFor(['merge', 'x'])).toBe('refs')
    expect(undoKindFor(['merge', '--abort'])).toBeNull()
    expect(undoKindFor(['push'])).toBeNull()
    expect(undoKindFor(['fetch', '--all'])).toBeNull()
  })

  it('undoes a commit keeping its changes staged, then redoes it', async () => {
    setup()
    r.write('a.txt', '2\n')
    r.sh('add', '.')
    const before = await captureState(g)
    r.sh('commit', '-q', '-m', 'second')
    const after = await captureState(g)
    expect((await restoreState(g, before, true)).ok).toBe(true)
    expect(r.sh('log', '--format=%s').trim()).toBe('first')
    expect(r.sh('diff', '--cached', '--name-only').trim()).toBe('a.txt')
    expect((await restoreState(g, after, true)).ok).toBe(true)
    expect(r.sh('log', '-1', '--format=%s').trim()).toBe('second')
    expect(r.sh('status', '--porcelain').trim()).toBe('')
  })

  it('undoes the very first commit back to an unborn branch', async () => {
    r = tempRepo()
    r.write('a.txt', '1\n')
    r.sh('add', '.')
    const before = await captureState(g)
    r.sh('commit', '-q', '-m', 'first')
    expect((await restoreState(g, before, true)).ok).toBe(true)
    expect(() => r.sh('rev-parse', '--verify', 'HEAD')).toThrow()
    expect(r.sh('diff', '--cached', '--name-only').trim()).toBe('a.txt')
  })

  it('undoes an amend', async () => {
    setup()
    const orig = r.sh('rev-parse', 'HEAD').trim()
    const before = await captureState(g)
    r.write('a.txt', 'amended\n')
    r.sh('commit', '-q', '-a', '--amend', '-m', 'first (amended)')
    expect((await restoreState(g, before, true)).ok).toBe(true)
    expect(r.sh('rev-parse', 'HEAD').trim()).toBe(orig)
    expect(r.sh('diff', '--cached').trim()).toContain('+amended')
  })

  it('restores deleted branches and removes created ones', async () => {
    setup()
    r.sh('branch', 'old')
    const before = await captureState(g)
    r.sh('branch', '-D', 'old')
    r.sh('branch', 'new')
    expect((await restoreState(g, before, false)).ok).toBe(true)
    expect(r.sh('branch', '--format=%(refname:short)').trim().split('\n').sort()).toEqual(['main', 'old'])
  })

  it('undoes a checkout, a merge and a hard reset', async () => {
    setup()
    r.sh('switch', '-q', '-c', 'feat')
    r.write('b.txt', 'b\n')
    r.commit('feat work')
    let before = await captureState(g)
    r.sh('switch', '-q', 'main')
    expect((await restoreState(g, before, false)).ok).toBe(true)
    expect(r.sh('branch', '--show-current').trim()).toBe('feat')

    r.sh('switch', '-q', 'main')
    r.write('c.txt', 'c\n')
    r.commit('main work')
    before = await captureState(g)
    r.sh('merge', '-q', '--no-ff', 'feat', '-m', 'merge feat')
    const merged = await captureState(g)
    expect((await restoreState(g, before, false)).ok).toBe(true)
    expect(r.sh('log', '-1', '--format=%s').trim()).toBe('main work')
    expect(existsSync(join(r.dir, 'b.txt'))).toBe(false)
    expect((await restoreState(g, merged, false)).ok).toBe(true)
    expect(r.sh('log', '-1', '--format=%s').trim()).toBe('merge feat')

    before = await captureState(g)
    r.sh('reset', '-q', '--hard', 'HEAD~2')
    expect((await restoreState(g, before, false)).ok).toBe(true)
    expect(r.sh('log', '-1', '--format=%s').trim()).toBe('merge feat')
    expect(sameState(await captureState(g), before)).toBe(true)
  })

  it('refuses to clobber local changes when undoing a merge', async () => {
    setup()
    r.sh('switch', '-q', '-c', 'feat')
    r.write('a.txt', 'feat\n')
    r.commit('feat')
    r.sh('switch', '-q', 'main')
    const before = await captureState(g)
    r.sh('merge', '-q', 'feat')
    r.write('a.txt', 'local edit\n')
    const res = await restoreState(g, before, false)
    expect(res.ok).toBe(false)
    expect(readFileSync(join(r.dir, 'a.txt'), 'utf8')).toBe('local edit\n')
  })

  it('brings back discarded tracked and untracked changes', async () => {
    setup()
    r.write('a.txt', 'edited\n')
    r.write('new.txt', 'brand new\n')
    const backup = await backupBeforeDiscard(g, async (p) => readFileSync(join(r.dir, p), 'utf8'), ['new.txt'])
    r.sh('reset', '-q', '--hard')
    r.sh('clean', '-fdq')
    const res = await restoreDiscard(g, async (p, c) => (await import('node:fs')).writeFileSync(join(r.dir, p), c), backup!)
    expect(res.ok, res.err).toBe(true)
    expect(readFileSync(join(r.dir, 'a.txt'), 'utf8')).toBe('edited\n')
    expect(readFileSync(join(r.dir, 'new.txt'), 'utf8')).toBe('brand new\n')
  })
})
