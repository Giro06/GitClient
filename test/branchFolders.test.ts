import { describe, expect, it } from 'vitest'
import { displayPath, EMPTY_FOLDERS, groupByPrefix, moveToFolder, prune, removeFolder, renameFolder } from '../src/renderer/src/branchFolders'
import type { Ref } from '../src/shared/types'

const ref = (name: string, kind: Ref['kind'] = 'head'): Ref => ({ name, kind, fullName: `refs/${kind}/${name}`, hash: 'h', isCurrent: false }) as Ref
const names = ['main', 'cpi', 'cpi-development-2', 'cpi-gummy-snake', 'cpi-voxel', 'giray-cpi', 'cut-slit', 'cork-walls', 'levels/distributed-pipeline', 'launcher-move', 'levels-100-plan']
const refs = names.map((n) => ref(n))

describe('branch folders', () => {
  it('puts a branch under its folder with its own name, a remote one too', () => {
    const f = moveToFolder(EMPTY_FOLDERS, [ref('cpi-voxel'), ref('origin/1.3.x_Nets', 'remote')], ' cpi / exp ')
    expect(displayPath(ref('cpi-voxel'), f)).toEqual(['cpi', 'exp', 'cpi-voxel'])
    expect(displayPath(ref('origin/1.3.x_Nets', 'remote'), f, 1)).toEqual(['cpi', 'exp', '1.3.x_Nets'])
    // a local and a remote branch of the same name are separate
    expect(displayPath(ref('cpi-voxel', 'remote'), f)).toEqual(['cpi-voxel'])
    expect(f.folders).toEqual(['cpi/exp'])
  })

  it('groups the cpi-… branches by prefix and leaves the rest', () => {
    const f = groupByPrefix(EMPTY_FOLDERS, refs)
    expect(Object.entries(f.assign).filter(([, p]) => p === 'cpi').map(([k]) => k)).toEqual(['head:cpi', 'head:cpi-development-2', 'head:cpi-gummy-snake', 'head:cpi-voxel'])
    // levels-100-plan is alone (levels/… already sits in a real folder); giray-cpi, main untouched
    expect(f.assign['head:levels-100-plan']).toBeUndefined()
    expect(f.assign['head:giray-cpi']).toBeUndefined()
    expect(f.assign['head:main']).toBeUndefined()
    // running it again changes nothing
    expect(groupByPrefix(f, refs)).toBe(f)
  })

  it('takes a branch out, renames and removes folders', () => {
    let f = moveToFolder(EMPTY_FOLDERS, [ref('cpi'), ref('cpi-voxel')], 'cpi')
    f = moveToFolder(f, [ref('cut-slit')], 'cpi/old')
    f = moveToFolder(f, [ref('cpi')], null)
    expect(f.assign).toEqual({ 'head:cpi-voxel': 'cpi', 'head:cut-slit': 'cpi/old' })
    f = renameFolder(f, 'cpi', 'ads/cpi')
    expect(f.assign).toEqual({ 'head:cpi-voxel': 'ads/cpi', 'head:cut-slit': 'ads/cpi/old' })
    expect(f.folders).toEqual(['ads/cpi', 'ads/cpi/old'])
    f = removeFolder(f, 'ads/cpi')
    expect(f).toEqual({ assign: {}, folders: [] })
  })

  it('forgets deleted branches but keeps the object when nothing changed', () => {
    const f = moveToFolder(EMPTY_FOLDERS, [ref('cpi-voxel'), ref('gone')], 'cpi')
    expect(prune(f, refs).assign).toEqual({ 'head:cpi-voxel': 'cpi' })
    const clean = prune(f, refs)
    expect(prune(clean, refs)).toBe(clean)
  })
})
