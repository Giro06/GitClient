// Read-only smoke test against real repositories on this machine (opt-in, never in CI):
//   REAL_REPOS="/path/a:/path/b" npx vitest run test/real-repos.test.ts
// Only reads: snapshot, graph layout, commit detail and diffs. Nothing is written to the repos.
import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { commitDetail, diff, snapshot } from '../src/main/git'
import { parseDiff } from '../src/renderer/src/diff'
import { assignBranches } from '../src/renderer/src/branches'
import { layout, PALETTE } from '../src/renderer/src/graph'

const repos = (process.env.REAL_REPOS ?? '').split(':').filter(Boolean)
const report: string[] = []

describe.skipIf(!repos.length)('real repositories (read-only)', () => {
  for (const repo of repos) {
    it(repo.split('/').pop()!, { timeout: 120_000 }, async () => {
      const git = (...a: string[]): string => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } })
      const t0 = performance.now()
      const s = await snapshot(repo)
      const tSnap = performance.now() - t0

      // status matches git's own porcelain output
      const porcelain = git('status', '--porcelain=v1', '--untracked-files=all').split('\n').filter(Boolean)
      const ours = new Set([...s.status.staged, ...s.status.unstaged, ...s.status.conflicted].map((f) => f.path))
      expect(ours.size).toBe(new Set(porcelain.map((l) => l.slice(3).replace(/^.* -> /, '').replace(/^"|"$/g, ''))).size)
      expect(s.status.branch).toBe(git('branch', '--show-current').trim() || null)

      // commits: children before parents, refs land on loaded commits (when inside the window)
      const index = new Map(s.commits.map((c, i) => [c.hash, i]))
      for (const [i, c] of s.commits.entries()) for (const p of c.parents) if (index.has(p)) expect(index.get(p)!).toBeGreaterThan(i)
      const head = s.status.head
      if (head && index.size < 3000) expect(index.has(head)).toBe(true)

      // graph: lanes leaving a row are exactly the lanes entering the next one
      const t1 = performance.now()
      const bm = assignBranches(s.commits, s.refs, s.status.branch, PALETTE.length)
      const { rows, maxWidth } = layout(s.commits, { pinned: bm.mainChain, colorOf: (h) => bm.byCommit.get(h)?.color })
      for (const [i, c] of s.commits.entries()) if (bm.mainChain.has(c.hash)) expect(rows[i].col).toBe(0)
      for (const [i, c] of s.commits.entries()) if (!bm.mainChain.has(c.hash)) expect(rows[i].col).toBeGreaterThan(0)
      const tLayout = performance.now() - t1
      for (let i = 0; i < rows.length - 1; i++) {
        const bottom = [...new Set(rows[i].segs.filter((x) => x.y2 === 'bottom').map((x) => x.x2))].sort()
        const top = [...new Set(rows[i + 1].segs.filter((x) => x.y1 === 'top').map((x) => x.x1))].sort()
        expect(top, `${repo} row ${i}`).toEqual(bottom)
      }

      // details + a diff parse for HEAD and the first changed file
      if (head) {
        const d = await commitDetail(repo, head)
        expect(d.hash).toBe(head)
        const f = d.files[0]
        if (f) parseDiff(await diff(repo, { kind: 'commit', hash: head, parent: d.parents[0], path: f.path }))
      }
      const dirty = s.status.unstaged.find((f) => f.state !== '?')
      if (dirty) parseDiff(await diff(repo, { kind: 'unstaged', path: dirty.path }))

      report.push(
        `${repo.split('/').pop()}: ${s.commits.length} commits, ${s.refs.length} refs, ${ours.size} changed files, ` +
          `${maxWidth} lanes | snapshot ${tSnap.toFixed(0)} ms, layout ${tLayout.toFixed(0)} ms`
      )
    })
  }
  it.skipIf(!repos.length)('report', () => console.log('\n' + report.join('\n')))
})
