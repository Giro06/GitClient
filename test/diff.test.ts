import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { applyPatch, diff } from '../src/main/git'
import { buildPatch, parseDiff } from '../src/renderer/src/diff'
import { tempRepo } from './helpers'

const SAMPLE = `diff --git a/f.txt b/f.txt
index 1111111..2222222 100644
--- a/f.txt
+++ b/f.txt
@@ -1,4 +1,4 @@
 one
-two
+TWO
+two and a half
 three
-four
`

describe('diff: parse', () => {
  it('numbers old/new lines and separates the header', () => {
    const fd = parseDiff(SAMPLE)
    expect(fd.header).toHaveLength(4)
    expect(fd.hunks).toHaveLength(1)
    const l = fd.hunks[0].lines
    expect(l.map((x) => x.kind)).toEqual(['ctx', 'del', 'add', 'add', 'ctx', 'del'])
    expect(l[1]).toMatchObject({ oldNo: 2, text: 'two' })
    expect(l[2]).toMatchObject({ newNo: 2, text: 'TWO' })
    expect(l[4]).toMatchObject({ oldNo: 3, newNo: 4 })
  })

  it('flags binary diffs', () => {
    expect(parseDiff('diff --git a/x b/x\nBinary files a/x and b/x differ\n').binary).toBe(true)
  })
})

describe('diff: partial patches', () => {
  it('forward: unselected "-" becomes context, unselected "+" is dropped', () => {
    const p = buildPatch(parseDiff(SAMPLE), 0, new Set([2]), true)
    expect(p.split('\n').slice(5)).toEqual([' one', ' two', '+TWO', ' three', ' four', ''])
  })

  it('reverse: unselected "+" becomes context, unselected "-" is dropped', () => {
    const p = buildPatch(parseDiff(SAMPLE), 0, new Set([1]), false)
    expect(p.split('\n').slice(5)).toEqual([' one', '-two', ' TWO', ' two and a half', ' three', ''])
  })
})

describe('diff: hunk and line staging against a real repo', () => {
  let r: ReturnType<typeof tempRepo>
  afterEach(() => r.cleanup())

  const setup = (): void => {
    r = tempRepo()
    r.write('f.txt', Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n') + '\n')
    r.commit('init')
    const lines = readFileSync(join(r.dir, 'f.txt'), 'utf8').split('\n')
    lines[1] = 'line 2 CHANGED'
    lines[25] = 'line 26 CHANGED'
    lines.splice(26, 0, 'inserted')
    r.write('f.txt', lines.join('\n'))
  }

  it('stages exactly one hunk', async () => {
    setup()
    const fd = parseDiff(await diff(r.dir, { kind: 'unstaged', path: 'f.txt' }))
    expect(fd.hunks).toHaveLength(2)
    const res = await applyPatch(r.dir, buildPatch(fd, 1, null, true), { cached: true, reverse: false })
    expect(res.ok, res.err).toBe(true)
    const staged = r.sh('diff', '--cached')
    expect(staged).toContain('+line 26 CHANGED')
    expect(staged).not.toContain('line 2 CHANGED')
  })

  it('stages a single selected line, then unstages it again', async () => {
    setup()
    const fd = parseDiff(await diff(r.dir, { kind: 'unstaged', path: 'f.txt' }))
    const h = fd.hunks[1]
    const inserted = h.lines.findIndex((l) => l.kind === 'add' && l.text === 'inserted')
    const res = await applyPatch(r.dir, buildPatch(fd, 1, new Set([inserted]), true), { cached: true, reverse: false })
    expect(res.ok, res.err).toBe(true)
    const staged = r.sh('diff', '--cached')
    expect(staged).toContain('+inserted')
    expect(staged).not.toContain('CHANGED')

    const sfd = parseDiff(await diff(r.dir, { kind: 'staged', path: 'f.txt' }))
    const idx = sfd.hunks[0].lines.findIndex((l) => l.kind === 'add')
    const un = await applyPatch(r.dir, buildPatch(sfd, 0, new Set([idx]), false), { cached: true, reverse: true })
    expect(un.ok, un.err).toBe(true)
    expect(r.sh('diff', '--cached')).toBe('')
  })

  it('discards a hunk from the worktree', async () => {
    setup()
    const fd = parseDiff(await diff(r.dir, { kind: 'unstaged', path: 'f.txt' }))
    const res = await applyPatch(r.dir, buildPatch(fd, 0, null, false), { cached: false, reverse: true })
    expect(res.ok, res.err).toBe(true)
    const content = readFileSync(join(r.dir, 'f.txt'), 'utf8')
    expect(content).toContain('line 2\n')
    expect(content).toContain('line 26 CHANGED')
  })

  it('shows untracked files as an all-added diff', async () => {
    r = tempRepo()
    r.write('a.txt', 'a\n')
    r.commit('init')
    r.write('new.txt', 'hello\nworld\n')
    const fd = parseDiff(await diff(r.dir, { kind: 'unstaged', path: 'new.txt', untracked: true }))
    expect(fd.hunks[0].lines.map((l) => l.kind)).toEqual(['add', 'add'])
  })
})

describe('diff: word highlight and split rows', () => {
  it('marks only the changed words of a modified line', async () => {
    const { wordDiff } = await import('../src/renderer/src/diff')
    const w = wordDiff('const speed = 5;', 'const speed = 7;')!
    expect(w.a.filter((s) => s.changed).map((s) => s.text)).toEqual(['5'])
    expect(w.b.filter((s) => s.changed).map((s) => s.text)).toEqual(['7'])
    expect(wordDiff('completely different', 'nothing alike here at all')).toBeNull()
  })

  it('pairs replaced lines and builds side-by-side rows', async () => {
    const { pairChanges, splitRows } = await import('../src/renderer/src/diff')
    const h = parseDiff(SAMPLE).hunks[0]
    const pairs = pairChanges(h)
    expect(pairs.get(1)).toBe(2) // "-two" <-> "+TWO"
    const rows = splitRows(h)
    expect(rows.map((r) => [r.left?.line.text ?? null, r.right?.line.text ?? null])).toEqual([
      ['one', 'one'],
      ['two', 'TWO'],
      [null, 'two and a half'],
      ['three', 'three'],
      ['four', null]
    ])
  })
})
