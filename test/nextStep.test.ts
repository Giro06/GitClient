import { describe, expect, it } from 'vitest'
import type { RepoStatus } from '../src/shared/types'
import { nextStep, NextStepContext } from '../src/renderer/src/nextStep'

const base: RepoStatus = { branch: 'feature', head: 'abc', upstream: 'origin/feature', ahead: 0, behind: 0, staged: [], unstaged: [], conflicted: [], op: null }
const ctx: NextStepContext = { hasRemote: true, onTrunk: false, github: true, hasOpenPr: false }
const f = (path: string) => ({ path, state: 'M' as const })

describe('next step', () => {
  it.each<[string, Partial<RepoStatus>, Partial<NextStepContext>, ReturnType<typeof nextStep>]>([
    ['conflicts first', { conflicted: [f('a')], staged: [f('b')], op: 'merge' }, {}, { kind: 'resolve', n: 1 }],
    ['then an operation to continue', { op: 'rebase' }, {}, { kind: 'continue', op: 'rebase' }],
    ['staged changes: commit', { staged: [f('a'), f('b')], unstaged: [f('c')], ahead: 3 }, {}, { kind: 'commit', n: 2 }],
    ['only unstaged: commit all', { unstaged: [f('c')] }, {}, { kind: 'commitAll', n: 1 }],
    ['detached HEAD', { branch: null }, {}, { kind: 'detached' }],
    ['no upstream: publish', { upstream: undefined }, {}, { kind: 'publish', branch: 'feature' }],
    ['no upstream and no remote: nothing to do', { upstream: undefined }, { hasRemote: false }, { kind: 'upToDate' }],
    ['diverged: sync', { ahead: 2, behind: 3 }, {}, { kind: 'sync', ahead: 2, behind: 3 }],
    ['behind: pull', { behind: 3 }, {}, { kind: 'pull', behind: 3 }],
    ['ahead: push', { ahead: 2 }, {}, { kind: 'push', ahead: 2 }],
    ['pushed feature branch on GitHub: open a PR', {}, {}, { kind: 'openPr', branch: 'feature' }],
    ['…unless one is open', {}, { hasOpenPr: true }, { kind: 'upToDate' }],
    ['trunk never suggests a PR', { branch: 'main' }, { onTrunk: true }, { kind: 'upToDate' }],
    ['unborn repo', { head: null }, {}, { kind: 'upToDate' }]
  ])('%s', (_name, st, c, expected) => {
    expect(nextStep({ ...base, ...st }, { ...ctx, ...c })).toEqual(expected)
  })
})
