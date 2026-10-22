import { afterEach, describe, expect, it } from 'vitest'
import { commitDetail, snapshot, status } from '../src/main/git'
import { tempRepo } from './helpers'

let r: ReturnType<typeof tempRepo>
afterEach(() => r?.cleanup())

describe('git service', () => {
  it('handles an empty (unborn) repo', async () => {
    r = tempRepo()
    r.sh('remote', 'add', 'origin', 'https://example.com/never-fetched.git')
    const s = await snapshot(r.dir)
    expect(s.remotes).toEqual(['origin']) // known before any fetch created remote refs
    expect(s.commits).toEqual([])
    expect(s.status.head).toBeNull()
    expect(s.status.branch).toBe('main')
  })

  it('reads staged, unstaged, untracked and renamed files', async () => {
    r = tempRepo()
    r.write('a.txt', 'a\n')
    r.write('b.txt', 'b\n')
    r.write('with space.txt', 'x\n')
    r.commit('init')
    r.write('a.txt', 'a2\n')
    r.sh('add', 'a.txt')
    r.write('a.txt', 'a3\n') // staged AND unstaged
    r.sh('mv', 'b.txt', 'c.txt')
    r.write('with space.txt', 'y\n')
    r.write('new file.txt', 'n\n')
    const st = await status(r.dir)
    expect(st.staged).toEqual(
      expect.arrayContaining([
        { path: 'a.txt', origPath: undefined, state: 'M' },
        { path: 'c.txt', origPath: 'b.txt', state: 'R' }
      ])
    )
    expect(st.unstaged).toEqual(
      expect.arrayContaining([
        { path: 'a.txt', state: 'M' },
        { path: 'with space.txt', state: 'M' },
        { path: 'new file.txt', state: '?' }
      ])
    )
    expect(st.op).toBeNull()
  })

  it('builds commits, refs, tags and stashes', async () => {
    r = tempRepo()
    r.write('a.txt', '1\n')
    const c1 = r.commit('first')
    r.sh('tag', '-a', 'v1', '-m', 'release')
    r.sh('switch', '-q', '-c', 'feature')
    r.write('b.txt', '2\n')
    const c2 = r.commit('second')
    r.write('a.txt', 'dirty\n')
    r.sh('stash', 'push', '-q', '-m', 'wip thing')
    const s = await snapshot(r.dir)
    expect(s.commits.map((c) => c.hash)).toEqual([c2, c1]) // stash commits are excluded from the graph
    expect(s.commits[0]).toMatchObject({ parents: [c1], author: 'Test User', subject: 'second' })
    const byName = Object.fromEntries(s.refs.map((x) => [x.name, x]))
    expect(byName.main).toMatchObject({ kind: 'head', hash: c1, isCurrent: false })
    expect(byName.feature).toMatchObject({ kind: 'head', hash: c2, isCurrent: true })
    expect(byName.v1).toMatchObject({ kind: 'tag', hash: c1 }) // annotated tag peeled to its commit
    expect(s.stashes).toHaveLength(1)
    expect(s.stashes[0].message).toContain('wip thing')
  })

  it('reports ahead/behind against an upstream', async () => {
    const origin = tempRepo()
    origin.write('a.txt', '1\n')
    origin.commit('base')
    r = tempRepo()
    r.sh('remote', 'add', 'origin', origin.dir)
    r.sh('fetch', '-q', 'origin')
    r.sh('switch', '-q', '-c', 'work', '--track', 'origin/main')
    r.write('b.txt', 'local\n')
    r.commit('local change')
    origin.write('c.txt', 'remote\n')
    origin.commit('remote change')
    r.sh('fetch', '-q', 'origin')
    const s = await snapshot(r.dir)
    expect(s.status).toMatchObject({ branch: 'work', upstream: 'origin/main', ahead: 1, behind: 1 })
    expect(s.refs.find((x) => x.name === 'origin/main')?.kind).toBe('remote')
    expect(s.remotes).toEqual(['origin'])
    origin.cleanup()
  })

  it('detects merge conflicts and the in-progress operation', async () => {
    r = tempRepo()
    r.write('f.txt', 'base\n')
    r.commit('base')
    r.sh('switch', '-q', '-c', 'other')
    r.write('f.txt', 'theirs\n')
    r.commit('theirs')
    r.sh('switch', '-q', 'main')
    r.write('f.txt', 'ours\n')
    r.commit('ours')
    try {
      r.sh('merge', 'other')
    } catch {
      /* conflict exit code expected */
    }
    const st = await status(r.dir)
    expect(st.op).toBe('merge')
    expect(st.conflicted).toEqual([{ path: 'f.txt', state: 'U' }])
  })

  it('lists files of a merge commit against its first parent and of a root commit', async () => {
    r = tempRepo()
    r.write('a.txt', '1\n')
    const root = r.commit('root')
    r.sh('switch', '-q', '-c', 'f')
    r.write('b.txt', '2\n')
    r.commit('add b')
    r.sh('switch', '-q', 'main')
    r.sh('merge', '-q', '--no-ff', 'f', '-m', 'merge f')
    const merge = r.sh('rev-parse', 'HEAD').trim()
    const d = await commitDetail(r.dir, merge)
    expect(d.parents).toHaveLength(2)
    expect(d.files).toEqual([{ path: 'b.txt', state: 'A', added: 1, removed: 0 }])
    expect(d.message).toBe('merge f')
    const rd = await commitDetail(r.dir, root)
    expect(rd.files).toEqual([{ path: 'a.txt', state: 'A', added: 1, removed: 0 }])
  })
})

describe('commit detail line counts', () => {
  it('counts added/removed lines per file, including renames, and leaves binaries without counts', async () => {
    r = tempRepo()
    r.write('a.txt', 'one\ntwo\nthree\n')
    r.write('bin.dat', 'x\u0000y')
    r.commit('base')
    r.write('a.txt', 'one\nTWO\nthree\nfour\n')
    r.sh('mv', 'bin.dat', 'moved.dat')
    r.write('moved.dat', 'x\u0000z')
    const h = r.commit('change')
    const d = await commitDetail(r.dir, h)
    expect(d.files.find((f) => f.path === 'a.txt')).toMatchObject({ added: 2, removed: 1 })
    const bin = d.files.find((f) => f.path === 'moved.dat')!
    expect(bin.added).toBeUndefined()
  })
})
