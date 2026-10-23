import { execFileSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import { lfsInfo, parseLfsAttributes, parseLfsLocks, parseLfsTrack } from '../src/main/git'
import { tempRepo } from './helpers'

const hasLfs = (() => {
  try {
    execFileSync('git', ['lfs', 'version'])
    return true
  } catch {
    return false
  }
})()

let r: ReturnType<typeof tempRepo>
afterEach(() => r?.cleanup())

describe('git lfs', () => {
  it('parses tracked patterns and locks', () => {
    expect(parseLfsTrack('Listing tracked patterns\n    *.psd (.gitattributes)\n    Assets/Art/** (Assets/.gitattributes)\nListing excluded patterns\n')).toEqual(['*.psd', 'Assets/Art/**'])
    expect(parseLfsLocks('[{"id":"7","path":"Assets/hero.psd","owner":{"name":"ozan"},"locked_at":"2026-10-01T00:00:00Z"}]')).toEqual([
      { id: '7', path: 'Assets/hero.psd', owner: 'ozan', lockedAt: '2026-10-01T00:00:00Z' }
    ])
    expect(parseLfsLocks('not json')).toEqual([])
  })

  it('reads LFS patterns from .gitattributes, including nested ones', () => {
    expect(parseLfsAttributes('# art\n*.psd filter=lfs diff=lfs merge=lfs -text\n*.cs text\n')).toEqual(['*.psd'])
    expect(parseLfsAttributes('*.fbx filter=lfs diff=lfs merge=lfs -text\n', 'Assets/Art')).toEqual(['Assets/Art/*.fbx'])
  })

  it.skipIf(!hasLfs)('never modifies the repo (no hooks installed) just by reading LFS state', async () => {
    r = tempRepo()
    r.write('.gitattributes', '*.psd filter=lfs diff=lfs merge=lfs -text\n')
    r.commit('attrs')
    const info = await lfsInfo(r.dir)
    expect(info.used).toBe(true)
    expect(info.patterns).toEqual(['*.psd'])
    const { existsSync } = await import('node:fs')
    const { join } = await import('node:path')
    expect(existsSync(join(r.dir, '.git', 'hooks', 'pre-push'))).toBe(false)
  })

  it.skipIf(!hasLfs)('reports a repo that tracks files with LFS', async () => {
    r = tempRepo()
    expect((await lfsInfo(r.dir)).used).toBe(false)
    r.sh('lfs', 'install', '--local')
    r.sh('lfs', 'track', '*.psd')
    r.write('hero.psd', 'binary-ish content\n')
    r.commit('Add art with LFS')
    const info = await lfsInfo(r.dir)
    expect(info).toMatchObject({ installed: true, used: true, patterns: ['*.psd'], missing: 0 })
  })
})
