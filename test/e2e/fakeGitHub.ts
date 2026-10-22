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
export async function startFakeGitHub(opts: { token: string; login: string; orgs: string[]; repos: FakeRepo[] }): Promise<{ url: string; server: Server }> {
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
    json(404, { message: 'Not Found' })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server }
}
