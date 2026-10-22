import { createServer, Server } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface FakeRepo {
  owner: string
  name: string
  private?: boolean
  description?: string
  cloneUrl: string
}

/** Minimal GitHub REST stand-in: /user, /user/orgs, /user/repos for a single bearer token. */
export interface FakePull {
  number: number
  title: string
  head: string
  headSha: string
  base: string
  body?: string
  draft?: boolean
  ci?: 'failure' | 'success' | 'pending'
}

export async function startFakeGitHub(opts: { token: string; login: string; orgs: string[]; repos: FakeRepo[]; pulls?: FakePull[] }): Promise<{ url: string; server: Server; pulls: FakePull[] }> {
  const pulls = opts.pulls ?? []
  const server = createServer((req, res) => {
    const json = (status: number, body: unknown): void => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    if (req.headers.authorization !== `Bearer ${opts.token}`) return json(401, { message: 'Bad credentials' })
    const path = (req.url ?? '').split('?')[0]
    if (path === '/user') return json(200, { login: opts.login, id: 1, name: opts.login, email: `${opts.login}@example.com` })
    if (path === '/user/orgs') return json(200, opts.orgs.map((login) => ({ login })))
    if (path === '/user/repos')
      return json(
        200,
        opts.repos.map((r) => ({
          full_name: `${r.owner}/${r.name}`,
          name: r.name,
          owner: { login: r.owner },
          private: !!r.private,
          fork: false,
          archived: false,
          description: r.description ?? null,
          pushed_at: '2026-10-01T00:00:00Z',
          clone_url: r.cloneUrl,
          ssh_url: r.cloneUrl
        }))
      )
    const repoPath = /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(path)
    if (repoPath) {
      const [, owner, name, rest] = repoPath
      if (!rest) return json(200, { full_name: `${owner}/${name}` })
      if (rest === '/pulls' && req.method === 'GET')
        return json(
          200,
          pulls.map((p) => ({ number: p.number, title: p.title, user: { login: opts.login }, head: { ref: p.head, sha: p.headSha, repo: { full_name: `${owner}/${name}` } }, base: { ref: p.base }, draft: !!p.draft, html_url: `https://github.com/${owner}/${name}/pull/${p.number}`, updated_at: '2026-10-01T00:00:00Z' }))
        )
      if (rest === '/pulls' && req.method === 'POST') {
        let raw = ''
        req.on('data', (d) => (raw += d))
        req.on('end', () => {
          const b = JSON.parse(raw)
          if (pulls.some((p) => p.head === b.head)) return json(422, { message: 'Validation Failed', errors: [{ message: `A pull request already exists for ${owner}:${b.head}.` }] })
          const number = Math.max(0, ...pulls.map((p) => p.number)) + 1
          pulls.push({ number, title: b.title, head: b.head, headSha: '', base: b.base, body: b.body, draft: b.draft })
          json(201, { number, html_url: `https://github.com/${owner}/${name}/pull/${number}` })
        })
        return
      }
      const checks = /^\/commits\/([^/]+)\/check-runs$/.exec(rest)
      if (checks) {
        const p = pulls.find((x) => x.headSha === checks[1])
        return json(200, { check_runs: p?.ci ? [{ status: p.ci === 'pending' ? 'in_progress' : 'completed', conclusion: p.ci === 'pending' ? null : p.ci }] : [] })
      }
    }
    json(404, { message: 'Not Found' })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server, pulls }
}
