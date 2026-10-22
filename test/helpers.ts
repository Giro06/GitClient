import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Throwaway git repo with deterministic identity. */
export function tempRepo(): { dir: string; sh: (...args: string[]) => string; write: (f: string, c: string) => void; commit: (msg: string) => string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'gitclient-test-'))
  const sh = (...args: string[]): string =>
    execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' } })
  sh('init', '-q', '-b', 'main')
  sh('config', 'user.name', 'Test User')
  sh('config', 'user.email', 'test@example.com')
  sh('config', 'commit.gpgsign', 'false')
  const write = (f: string, c: string): void => writeFileSync(join(dir, f), c)
  const commit = (msg: string): string => {
    sh('add', '-A')
    sh('commit', '-q', '-m', msg)
    return sh('rev-parse', 'HEAD').trim()
  }
  return { dir, sh, write, commit, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}
