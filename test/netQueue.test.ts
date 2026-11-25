import { describe, expect, it } from 'vitest'
import { createNetQueue, gitSubcommand, lastProgress, stripProgress } from '../src/main/netQueue'
import type { GitResult } from '../src/shared/types'

/** A fake git whose runs finish only when the test says so. */
function fakeRunner(): { run: (repo: string, args: string[]) => Promise<GitResult>; calls: string[]; finish(i: number): void } {
  const calls: string[] = []
  const done: (() => void)[] = []
  return {
    calls,
    run: (repo, args) => {
      calls.push(`${repo}:${args.join(' ')}`)
      return new Promise((res) => done.push(() => res({ ok: true, out: args.join(' '), err: '' })))
    },
    finish: (i) => done[i]()
  }
}
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

describe('remote operations queue', () => {
  it('joins a fetch asked for while the same repo is already fetching', async () => {
    const f = fakeRunner()
    const q = createNetQueue(f.run)
    const a = q('r', ['fetch', '--all', '--prune'])
    const b = q('r', ['fetch', '--all', '--prune', '--tags'])
    const c = q('r', ['-c', 'x=y', 'fetch'])
    await tick()
    expect(f.calls).toEqual(['r:fetch --all --prune'])
    f.finish(0)
    expect(await b).toBe(await a)
    expect(await c).toBe(await a)
    // once it ended, the next fetch really runs
    void q('r', ['fetch'])
    await tick()
    expect(f.calls).toHaveLength(2)
  })

  it('runs pulls and pushes of one repo one after another, other repos in parallel', async () => {
    const f = fakeRunner()
    const q = createNetQueue(f.run)
    const fetch = q('r', ['fetch'])
    const pull = q('r', ['pull', '--no-rebase'])
    const other = q('s', ['fetch'])
    await tick()
    expect(f.calls).toEqual(['r:fetch', 's:fetch'])
    f.finish(0)
    await fetch
    await tick()
    expect(f.calls).toEqual(['r:fetch', 's:fetch', 'r:pull --no-rebase'])
    f.finish(2)
    f.finish(1)
    expect((await pull).out).toBe('pull --no-rebase')
    expect((await other).out).toBe('fetch')
  })

  it('a failed run does not block the queue', async () => {
    let n = 0
    const q = createNetQueue(async () => {
      if (n++ === 0) throw new Error('boom')
      return { ok: true, out: 'second', err: '' }
    })
    await expect(q('r', ['push'])).rejects.toThrow('boom')
    expect((await q('r', ['push'])).out).toBe('second')
  })

  it('finds the subcommand past -c options', () => {
    expect(gitSubcommand(['-c', 'credential.username=x', 'fetch', '--all'])).toBe('fetch')
    expect(gitSubcommand(['--no-pager', 'push'])).toBe('push')
  })
})

describe('git progress', () => {
  it('keeps the latest meter of a chunk', () => {
    expect(lastProgress('remote: Counting objects: 100% (631/631), done.\nReceiving objects:  12% (76/631), 40.00 MiB | 3.80 MiB/s\rReceiving objects:  13% (83/631), 44.10 MiB | 3.81 MiB/s')).toBe(
      'Receiving objects:  13% (83/631), 44.10 MiB | 3.81 MiB/s'
    )
    expect(lastProgress('From github.com:o/r\n')).toBeNull()
  })

  it('strips meters from stderr but keeps real messages', () => {
    const err = 'remote: Enumerating objects: 5, done.\nReceiving objects:  50% (1/2)\rReceiving objects: 100% (2/2), done.\nFrom /x/remote\n   abc..def  main -> origin/main\nerror: some real problem\n'
    expect(stripProgress(err)).toBe('From /x/remote\n   abc..def  main -> origin/main\nerror: some real problem\n')
  })
})
