import { describe, expect, it } from 'vitest'
import { groupMeta, hasMeta, rowPaths } from '../src/renderer/src/unity'

const f = (path: string, state = 'M' as const) => ({ path, state })

describe('unity .meta grouping', () => {
  it('folds a .meta into its asset, keeps orphans, keeps order', () => {
    const out = groupMeta([f('Assets/a.png'), f('Assets/a.png.meta'), f('Assets/b.cs.meta'), f('Assets/Folder.meta'), f('Assets/Folder/c.cs'), f('readme.md')])
    expect(out.map((x) => x.path)).toEqual(['Assets/a.png', 'Assets/b.cs.meta', 'Assets/Folder.meta', 'Assets/Folder/c.cs', 'readme.md'])
    expect(out[0].meta?.path).toBe('Assets/a.png.meta')
    expect(rowPaths(out[0])).toEqual(['Assets/a.png', 'Assets/a.png.meta'])
    expect(rowPaths(out[1])).toEqual(['Assets/b.cs.meta'])
  })

  it('detects whether a list has .meta files at all', () => {
    expect(hasMeta([f('a.cs')])).toBe(false)
    expect(hasMeta([f('a.cs.meta')])).toBe(true)
  })
})

describe('lfs pattern matching', async () => {
  const { matchesPattern } = await import('../src/renderer/src/unity')
  it.each([
    ['Assets/Art/hero.psd', '*.psd', true],
    ['hero.psd', '*.psd', true],
    ['Assets/Art/hero.png', '*.psd', false],
    ['Assets/Art/deep/x.fbx', 'Assets/Art/**', true],
    ['Assets/Other/x.fbx', 'Assets/Art/**', false],
    ['Assets/a.wav', 'Assets/*.wav', true],
    ['Assets/sub/a.wav', 'Assets/*.wav', false]
  ])('%s vs %s', (path, pattern, expected) => expect(matchesPattern(path, pattern)).toBe(expected))
})
