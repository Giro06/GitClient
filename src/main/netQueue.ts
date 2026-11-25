// Remote operations per repo run one at a time. A fetch asked for while another fetch of the same repo
// is running (auto-fetch + a click, or impatient clicks on a slow network) joins it instead of starting
// a second download: dozens of parallel fetches of a big Unity push split the bandwidth and none finished.
import type { GitResult } from '../shared/types'

type Run = (repo: string, args: string[], input?: string) => Promise<GitResult>

/** First word that is not an option or a `-c key=value` pair. */
export function gitSubcommand(args: string[]): string {
  return args.find((a, i) => !a.startsWith('-') && args[i - 1] !== '-c') ?? ''
}

export const NETWORK = new Set(['fetch', 'pull', 'push', 'ls-remote', 'clone', 'submodule', 'lfs'])

export function createNetQueue(run: Run): Run {
  const tails = new Map<string, Promise<unknown>>()
  const fetching = new Map<string, Promise<GitResult>>()
  return (repo, args, input) => {
    const isFetch = gitSubcommand(args) === 'fetch'
    const joined = isFetch ? fetching.get(repo) : undefined
    if (joined) return joined
    const p = (tails.get(repo) ?? Promise.resolve()).then(() => run(repo, args, input))
    const tail = p.catch(() => undefined)
    tails.set(repo, tail)
    void tail.then(() => tails.get(repo) === tail && tails.delete(repo))
    if (isFetch) {
      fetching.set(repo, p)
      void tail.then(() => fetching.get(repo) === p && fetching.delete(repo))
    }
    return p
  }
}

/** Last progress line git printed ("Receiving objects:  45% (284/631), 120.50 MiB | 3.80 MiB/s"). */
export function lastProgress(chunk: string): string | null {
  const lines = chunk.split(/[\r\n]+/).map((l) => l.replace(/^remote:\s*/, '').trim()).filter((l) => /\d+%/.test(l))
  return lines.length ? lines[lines.length - 1].replace(/,\s*done\.?$/, '') : null
}

/** Progress meters out of stderr, so error messages stay readable. */
export function stripProgress(err: string): string {
  return err
    .split('\n')
    .map((l) => l.split('\r').pop()!)
    .filter((l) => !/^(remote: )?(Enumerating|Counting|Compressing|Receiving|Resolving|Writing|Total|Delta|Updating files|Checking out)\b.*(\d+%|done)/.test(l.trim()))
    .join('\n')
}
