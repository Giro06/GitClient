import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { changedFiles, diff, rebaseInteractive, rebaseTodo, snapshot } from '../src/main/git'
import { tempRepo } from './helpers'

let r: ReturnType<typeof tempRepo>
afterEach(() => r?.cleanup())

// Same shim main/index.ts writes to userData.
const script = join(mkdtempSync(join(tmpdir(), 'gitclient-editor-')), 'git-editor.js')
writeFileSync(script, "const fs=require('fs');const a=process.argv.slice(2);if(a[0]==='copy')fs.copyFileSync(a[1],a[a.length-1]);\n")
const tools = (): { node: string; script: string; tmpDir: string } => ({ node: process.execPath, script, tmpDir: mkdtempSync(join(tmpdir(), 'gitclient-rb-')) })

function setup(): string[] {
  r = tempRepo()
  r.write('base.txt', 'base\n')
  r.commit('base')
  const hashes = ['one', 'two', 'three', 'four'].map((n) => {
    r.write(`${n}.txt`, `${n}\n`)
    return r.commit(n)
  })
  return hashes
}
const subjects = (): string[] => r.sh('log', '--format=%s').trim().split('\n')

describe('interactive rebase engine', () => {
  it('lists the commits to replay oldest first', async () => {
    const hs = setup()
    const base = r.sh('rev-parse', 'HEAD~4').trim()
    expect((await rebaseTodo(r.dir, base)).map((c) => c.hash)).toEqual(hs)
  })

  it('reorders, squashes, drops and rewords in one go', async () => {
    const [one, two, three, four] = setup()
    const base = r.sh('rev-parse', 'HEAD~4').trim()
    const res = await rebaseInteractive(
      r.dir,
      base,
      [
        { action: 'pick', hash: three },
        { action: 'reword', hash: one, message: 'one, reworded\n\nwith a body' },
        { action: 'squash', hash: two },
        { action: 'drop', hash: four }
      ],
      tools()
    )
    expect(res.ok, res.err).toBe(true)
    expect(subjects()).toEqual(['one, reworded', 'three', 'base'])
    const msg = r.sh('log', '-1', '--format=%B')
    expect(msg).toContain('with a body')
    expect(msg).toContain('two') // squash keeps the squashed commit's message
    expect(r.sh('show', '--name-only', '--format=', 'HEAD').trim().split('\n').sort()).toEqual(['one.txt', 'two.txt'])
    expect(r.sh('ls-files').includes('four.txt')).toBe(false)
  })

  it('fixup drops the message', async () => {
    const [, , three, four] = setup()
    const res = await rebaseInteractive(r.dir, r.sh('rev-parse', 'HEAD~2').trim(), [{ action: 'pick', hash: three }, { action: 'fixup', hash: four }], tools())
    expect(res.ok, res.err).toBe(true)
    expect(subjects().slice(0, 2)).toEqual(['three', 'two'])
    expect(r.sh('log', '-1', '--format=%B').trim()).toBe('three')
  })

  it('stops on conflicts and leaves a rebase in progress', async () => {
    r = tempRepo()
    r.write('f.txt', '0\n')
    r.commit('base')
    r.write('f.txt', '1\n')
    const a = r.commit('a')
    r.write('f.txt', '2\n')
    const b = r.commit('b')
    const res = await rebaseInteractive(r.dir, r.sh('rev-parse', 'HEAD~2').trim(), [{ action: 'pick', hash: b }, { action: 'pick', hash: a }], tools())
    expect(res.ok).toBe(false)
    expect((await snapshot(r.dir)).status.op).toBe('rebase')
    r.sh('rebase', '--abort')
  })
})

describe('graph filter, diff modes', () => {
  it('hides a branch or solos it', async () => {
    r = tempRepo()
    r.write('a', 'a\n')
    r.commit('A')
    r.sh('switch', '-q', '-c', 'feat')
    r.write('f', 'f\n')
    r.commit('F')
    r.sh('switch', '-q', 'main')
    r.write('b', 'b\n')
    r.commit('B')
    const all = await snapshot(r.dir)
    expect(all.commits.map((c) => c.subject).sort()).toEqual(['A', 'B', 'F'])
    const hidden = await snapshot(r.dir, { hidden: ['refs/heads/feat'], solo: [] })
    expect(hidden.commits.map((c) => c.subject)).toEqual(['B', 'A'])
    const solo = await snapshot(r.dir, { hidden: [], solo: ['refs/heads/feat'] })
    expect(solo.commits.map((c) => c.subject)).toEqual(['F', 'A'])
  })

  it('diffs a commit against the working directory and two commits, optionally ignoring whitespace', async () => {
    r = tempRepo()
    r.write('f.txt', 'a b\nc\n')
    const c1 = r.commit('one')
    r.write('f.txt', 'a  b\nc\nd\n')
    const c2 = r.commit('two')
    r.write('f.txt', 'a  b\nc\nd\ne\n')
    expect(await changedFiles(r.dir, c1, c2)).toEqual([{ path: 'f.txt', state: 'M' }])
    expect(await changedFiles(r.dir, c1, null)).toEqual([{ path: 'f.txt', state: 'M' }])
    expect(await diff(r.dir, { kind: 'worktree', hash: c1, path: 'f.txt' })).toContain('+e')
    const ws = await diff(r.dir, { kind: 'range', from: c1, to: c2, path: 'f.txt' }, { ignoreWhitespace: true })
    expect(ws).toContain('+d')
    expect(ws).not.toContain('-a b')
  })
})
