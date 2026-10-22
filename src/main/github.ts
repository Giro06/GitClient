// GitHub sign-in through the OAuth device flow (browser-based, no client secret needed).
// The resulting token is handed to git's own credential helper (osxkeychain / Git Credential Manager),
// keyed by GitHub login, so several accounts coexist and the terminal uses the same credentials.

import { git } from './git'

type Fetch = typeof fetch

export interface DeviceCode {
  deviceCode: string
  userCode: string
  verificationUri: string
  interval: number // seconds
  expiresIn: number
}

export interface GitHubUser {
  login: string
  name: string
  email: string
  orgs: string[] // lowercase org logins, used to auto-match remotes to this account
}

export type RepoAccess =
  | { kind: 'ok' }
  | { kind: 'oauth-restricted'; org: string } // org blocks this OAuth App until an owner approves it
  | { kind: 'sso-required'; url: string } // SAML SSO session needed for this token
  | { kind: 'no-access' }
  | { kind: 'unknown' }

// Overridable so E2E tests can point the app at a local fake GitHub.
const API = process.env.GITCLIENT_GITHUB_API || 'https://api.github.com'

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' }
export const SCOPES = 'repo read:user user:email workflow'

export async function startDeviceFlow(clientId: string, f: Fetch = fetch): Promise<DeviceCode> {
  const r = await f('https://github.com/login/device/code', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ client_id: clientId, scope: SCOPES })
  })
  const j = (await r.json()) as Record<string, unknown>
  if (!r.ok || j.error) throw new Error(String(j.error_description ?? j.error ?? `HTTP ${r.status}`))
  return {
    deviceCode: String(j.device_code),
    userCode: String(j.user_code),
    verificationUri: String(j.verification_uri),
    interval: Number(j.interval ?? 5),
    expiresIn: Number(j.expires_in ?? 900)
  }
}

/** Poll until the user approves in the browser. `isCancelled` lets the UI abort. */
export async function pollForToken(
  clientId: string,
  dc: DeviceCode,
  isCancelled: () => boolean,
  f: Fetch = fetch,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((res) => setTimeout(res, ms))
): Promise<string> {
  let interval = dc.interval
  const deadline = Date.now() + dc.expiresIn * 1000
  while (Date.now() < deadline) {
    await sleep(interval * 1000)
    if (isCancelled()) throw new Error('cancelled')
    const r = await f('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ client_id: clientId, device_code: dc.deviceCode, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' })
    })
    const j = (await r.json()) as Record<string, unknown>
    if (j.access_token) return String(j.access_token)
    if (j.error === 'authorization_pending') continue
    if (j.error === 'slow_down') {
      interval = Number(j.interval ?? interval + 5)
      continue
    }
    throw new Error(String(j.error_description ?? j.error ?? `HTTP ${r.status}`))
  }
  throw new Error('expired_token')
}

export async function fetchUser(token: string, f: Fetch = fetch): Promise<GitHubUser> {
  const headers = { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` }
  const u = (await (await f(`${API}/user`, { headers })).json()) as Record<string, unknown>
  if (!u.login) throw new Error(String(u.message ?? 'GitHub user lookup failed'))
  let email = u.email ? String(u.email) : ''
  if (!email) {
    try {
      const emails = (await (await f(`${API}/user/emails`, { headers })).json()) as { email: string; primary: boolean }[]
      email = emails.find((e) => e.primary)?.email ?? emails[0]?.email ?? ''
    } catch {
      /* scope missing: fall through */
    }
  }
  // GitHub's noreply address keeps commits attributed even when the real email is private.
  if (!email) email = `${u.id}+${u.login}@users.noreply.github.com`
  return { login: String(u.login), name: String(u.name ?? u.login), email, orgs: await fetchOrgs(token, f) }
}

export async function fetchOrgs(token: string, f: Fetch = fetch): Promise<string[]> {
  try {
    const r = await f(`${API}/user/orgs?per_page=100`, { headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` } })
    const list = (await r.json()) as { login: string }[]
    return Array.isArray(list) ? list.map((o) => o.login.toLowerCase()) : []
  } catch {
    return []
  }
}

export { parseGitHubRemote } from '../shared/github-url'

/** Ask the API why a token cannot see a repo; git itself only ever says "Repository not found". */
export async function diagnoseRepoAccess(token: string, owner: string, repo: string, f: Fetch = fetch): Promise<RepoAccess> {
  try {
    const r = await f(`${API}/repos/${owner}/${repo}`, { headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` } })
    if (r.ok) return { kind: 'ok' }
    const sso = r.headers?.get?.('x-github-sso')
    if (sso && /required/.test(sso)) return { kind: 'sso-required', url: /url=(\S+)/.exec(sso)?.[1] ?? 'https://github.com/settings/connections/applications' }
    const body = (await r.json().catch(() => ({}))) as { message?: string }
    if (r.status === 403 && /OAuth App access restrictions/i.test(body.message ?? '')) return { kind: 'oauth-restricted', org: owner }
    if (r.status === 404 || r.status === 403) return { kind: 'no-access' }
    return { kind: 'unknown' }
  } catch {
    return { kind: 'unknown' }
  }
}

/** Token stored for a login, read from the credential helper without prompting. */
export async function getToken(cwd: string, login: string): Promise<string | null> {
  const r = await git(cwd, ['-c', 'credential.interactive=false', 'credential', 'fill'], credentialInput(login))
  return r.ok ? (/^password=(.*)$/m.exec(r.out)?.[1] ?? null) : null
}

export function credentialInput(login: string, token?: string): string {
  return `protocol=https\nhost=github.com\nusername=${login}\n${token ? `password=${token}\n` : ''}\n`
}

/** Store / remove the token in whatever credential helper git is configured with. */
export async function storeCredential(cwd: string, login: string, token: string): Promise<void> {
  const r = await git(cwd, ['credential', 'approve'], credentialInput(login, token))
  if (!r.ok) throw new Error(r.err || 'git credential approve failed')
}

export async function removeCredential(cwd: string, login: string): Promise<void> {
  await git(cwd, ['credential', 'reject'], credentialInput(login))
}

/** Is there a stored credential for this login? Only asks the helper, never prompts. */
export async function hasCredential(cwd: string, login: string): Promise<boolean> {
  const r = await git(cwd, ['-c', 'credential.interactive=false', 'credential', 'fill'], credentialInput(login))
  return r.ok && /password=/.test(r.out)
}

export interface RemoteRepo {
  fullName: string
  owner: string
  name: string
  private: boolean
  fork: boolean
  archived: boolean
  description: string
  pushedAt: string
  cloneUrl: string
  sshUrl: string
}

/** Every repo the account can reach (own, collaborator, org member), most recently pushed first. */
export async function listRepos(token: string, f: Fetch = fetch, maxPages = 10): Promise<RemoteRepo[]> {
  const out: RemoteRepo[] = []
  let url: string | null = `${API}/user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator,organization_member`
  for (let page = 0; url && page < maxPages; page++) {
    const r: Response = await f(url, { headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` } })
    if (!r.ok) throw new Error(`GitHub ${r.status}`)
    const list = (await r.json()) as Record<string, unknown>[]
    for (const x of list) {
      const owner = (x.owner as { login: string }).login
      out.push({
        fullName: String(x.full_name),
        owner,
        name: String(x.name),
        private: !!x.private,
        fork: !!x.fork,
        archived: !!x.archived,
        description: String(x.description ?? ''),
        pushedAt: String(x.pushed_at ?? ''),
        cloneUrl: String(x.clone_url),
        sshUrl: String(x.ssh_url)
      })
    }
    url = /<([^>]+)>;\s*rel="next"/.exec(r.headers?.get?.('link') ?? '')?.[1] ?? null
  }
  return out
}

export type CiState = 'success' | 'failure' | 'pending' | null

export interface PullRequest {
  number: number
  title: string
  author: string
  head: string // branch name
  headSha: string
  headRepo: string | null // "owner/repo"; differs from the base repo for forks
  base: string
  draft: boolean
  url: string
  updatedAt: string
  ci: CiState
}

const ghHeaders = (token: string): Record<string, string> => ({ Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` })

/** Roll check runs up into one state: any failure wins, then anything still running, else success. */
export function ciState(runs: { status: string; conclusion: string | null }[]): CiState {
  if (!runs.length) return null
  if (runs.some((r) => ['failure', 'timed_out', 'cancelled', 'action_required'].includes(r.conclusion ?? ''))) return 'failure'
  if (runs.some((r) => r.status !== 'completed')) return 'pending'
  return 'success'
}

export async function listPulls(token: string, owner: string, repo: string, f: Fetch = fetch): Promise<PullRequest[]> {
  const r = await f(`${API}/repos/${owner}/${repo}/pulls?state=open&per_page=50&sort=updated&direction=desc`, { headers: ghHeaders(token) })
  if (!r.ok) throw new Error(`GitHub ${r.status}`)
  const list = (await r.json()) as Record<string, any>[] // eslint-disable-line @typescript-eslint/no-explicit-any
  const prs: PullRequest[] = list.map((p) => ({
    number: p.number,
    title: p.title,
    author: p.user?.login ?? '',
    head: p.head?.ref ?? '',
    headSha: p.head?.sha ?? '',
    headRepo: p.head?.repo?.full_name ?? null,
    base: p.base?.ref ?? '',
    draft: !!p.draft,
    url: p.html_url,
    updatedAt: p.updated_at,
    ci: null
  }))
  // CI for the most recently updated ones (one request each)
  await Promise.all(
    prs.slice(0, 20).map(async (p) => {
      try {
        const c = await f(`${API}/repos/${owner}/${repo}/commits/${p.headSha}/check-runs?per_page=100`, { headers: ghHeaders(token) })
        if (c.ok) p.ci = ciState(((await c.json()) as { check_runs: { status: string; conclusion: string | null }[] }).check_runs ?? [])
      } catch {
        /* leave unknown */
      }
    })
  )
  return prs
}

export async function createPull(
  token: string,
  owner: string,
  repo: string,
  pr: { title: string; body: string; head: string; base: string; draft: boolean },
  f: Fetch = fetch
): Promise<{ number: number; url: string }> {
  const r = await f(`${API}/repos/${owner}/${repo}/pulls`, { method: 'POST', headers: { ...ghHeaders(token), 'Content-Type': 'application/json' }, body: JSON.stringify(pr) })
  const j = (await r.json()) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!r.ok) throw new Error(j.errors?.[0]?.message ?? j.message ?? `GitHub ${r.status}`)
  return { number: j.number, url: j.html_url }
}
