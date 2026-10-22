import { afterEach, describe, expect, it } from 'vitest'
import { blame, fileHistory, parseBlame } from '../src/main/git'
import { tempRepo } from './helpers'

let r: ReturnType<typeof tempRepo>
afterEach(() => r?.cleanup())

describe('file history', () => {
  it('lists commits touching a file, following renames', async () => {
    r = tempRepo()
    r.write('old.txt', 'a\n')
    const c1 = r.commit('add old')
    r.write('other.txt', 'x\n')
    r.commit('unrelated')
    r.sh('mv', 'old.txt', 'new.txt')
    const c3 = r.commit('rename')
    r.write('new.txt', 'a\nb\n')
    const c4 = r.commit('edit new')
    const h = await fileHistory(r.dir, 'new.txt')
    expect(h.map((x) => x.hash)).toEqual([c4, c3, c1])
    expect(h[0]).toMatchObject({ subject: 'edit new', path: 'new.txt', state: 'M', author: 'Test User' })
    expect(h[1]).toMatchObject({ path: 'new.txt', state: 'R' })
    expect(h[2]).toMatchObject({ path: 'old.txt', state: 'A', parents: [] })
  })

  it('handles paths with spaces and unicode', async () => {
    r = tempRepo()
    r.write('çok güzel dosya.txt', '1\n')
    r.commit('ilk')
    const h = await fileHistory(r.dir, 'çok güzel dosya.txt')
    expect(h).toHaveLength(1)
    expect(h[0].path).toBe('çok güzel dosya.txt')
  })
})

describe('blame', () => {
  it('attributes each line to the commit that last changed it', async () => {
    r = tempRepo()
    r.write('f.txt', 'one\ntwo\nthree\n')
    const c1 = r.commit('base')
    r.write('f.txt', 'one\nTWO\nthree\nfour\n')
    const c2 = r.commit('edit')
    const b = await blame(r.dir, 'f.txt')
    expect(b.map((l) => [l.line, l.hash, l.text])).toEqual([
      [1, c1, 'one'],
      [2, c2, 'TWO'],
      [3, c1, 'three'],
      [4, c2, 'four']
    ])
    expect(b[0]).toMatchObject({ summary: 'base', author: 'Test User' })
    expect(b[3].summary).toBe('edit') // details reused for repeated chunks of the same commit
    const old = await blame(r.dir, 'f.txt', c1)
    expect(old.map((l) => l.text)).toEqual(['one', 'two', 'three'])
  })

  it('parses porcelain with tabs inside the code', () => {
    const h = 'a'.repeat(40)
    const raw = `${h} 1 1 1\nauthor X\nauthor-time 100\nsummary s\nfilename f\n\tif (x)\t{\n`
    expect(parseBlame(raw)).toEqual([{ hash: h, author: 'X', date: 100, summary: 's', line: 1, origLine: 1, origPath: 'f', text: 'if (x)\t{' }])
  })
})
