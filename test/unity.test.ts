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
