import { afterEach, describe, expect, it } from 'vitest'
import { blobDataUrl } from '../src/main/git'
import { png, tempRepo } from './helpers'

let r: ReturnType<typeof tempRepo>
afterEach(() => r?.cleanup())

describe('image blobs', () => {
  it('reads a file at a commit, in the index and in the working tree, as a data URL', async () => {
    r = tempRepo()
    r.write('icon.png', png(2, 2))
    const c1 = r.commit('add icon')
    r.write('icon.png', png(3, 3))
    r.sh('add', 'icon.png')
    r.write('icon.png', png(4, 4, [0, 0, 255, 255]))
    const head = await blobDataUrl(r.dir, c1, 'icon.png')
    const index = await blobDataUrl(r.dir, ':', 'icon.png')
    const work = await blobDataUrl(r.dir, null, 'icon.png')
    expect(head).toBe(`data:image/png;base64,${png(2, 2).toString('base64')}`)
    expect(index).toBe(`data:image/png;base64,${png(3, 3).toString('base64')}`)
    expect(work).toBe(`data:image/png;base64,${png(4, 4, [0, 0, 255, 255]).toString('base64')}`)
    expect(await blobDataUrl(r.dir, c1, 'missing.png')).toBeNull()
    expect(await blobDataUrl(r.dir, null, 'missing.png')).toBeNull()
  })
})
