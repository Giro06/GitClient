import { afterEach, describe, expect, it } from 'vitest'
import { searchCommits } from '../src/main/git'
import { tempRepo } from './helpers'

let r: ReturnType<typeof tempRepo>
afterEach(() => r?.cleanup())

describe('commit search', () => {
  it('finds commits by file path (case-insensitive, any folder) and by code change', async () => {
    r = tempRepo()
    r.write('Assets/Scripts/PlayerController.cs', 'speed = 5\n')
    const c1 = r.commit('player')
    r.write('Assets/Art/hero.png', 'x')
    const c2 = r.commit('art')
    r.write('Assets/Scripts/PlayerController.cs', 'speed = 5\njumpForce = 9\n')
    const c3 = r.commit('jump')
    r.sh('switch', '-q', '-c', 'side')
    r.write('docs/notes.md', 'jumpForce explained\n')
    const c4 = r.commit('notes')
    expect(await searchCommits(r.dir, 'path', 'playercontroller')).toEqual([c3, c1])
    expect(await searchCommits(r.dir, 'path', 'Art')).toEqual([c2])
    expect((await searchCommits(r.dir, 'code', 'jumpForce')).sort()).toEqual([c3, c4].sort()) // all branches
    expect(await searchCommits(r.dir, 'code', '')).toEqual([])
  })
})
