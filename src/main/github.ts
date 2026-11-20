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

/** An access token; with GitHub's expiring tokens (8 h) also the refresh token that renews it. */
export interface Grant {
  token: string
  refreshToken?: string
  expiresAt?: number // ms epoch
}

function toGrant(j: Record<string, unknown>, now: number): Grant {
  const g: Grant = { token: String(j.access_token) }
  if (j.refresh_token) g.refreshToken = String(j.refresh_token)
  if (j.expires_in) g.expiresAt = now + Number(j.expires_in) * 1000
  return g
}

/** Trade a refresh token for a new grant (device-flow tokens need no client secret). Refresh tokens rotate. */
export async function refreshGrant(clientId: string, refreshToken: string, f: Fetch = fetch, now = Date.now()): Promise<Grant> {
  const r = await f('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ client_id: clientId, grant_type: 'refresh_token', refresh_token: refreshToken })
  })
  const j = (await r.json()) as Record<string, unknown>
  if (!j.access_token) throw new Error(String(j.error ?? `HTTP ${r.status}`))
  return toGrant(j, now)
}

/** Poll until the user approves in the browser. `isCancelled` lets the UI abort. */
export async function pollForToken(
  clientId: string,
  dc: DeviceCode,
  isCancelled: () => boolean,
  f: Fetch = fetch,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((res) => setTimeout(res, ms))
): Promise<Grant> {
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
    if (j.access_token) return toGrant(j, Date.now())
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

// git erases a stored credential whenever a remote answers 401 for it (wrong account picked for a repo,
// an org blocking the OAuth App, a proxy hiccup...), which looked like being signed out every day.
// So every token is also kept under a host git never talks to, and put back when github.com's entry is gone.
export const BACKUP_HOST = 'gitclient-backup.invalid'
// Expiring tokens: "<expiresAt ms>:<refresh token>" is kept here and the access token renewed before it lapses.
export const REFRESH_HOST = 'gitclient-refresh.invalid'
const RENEW_BEFORE_MS = 30 * 60 * 1000

async function fill(cwd: string, login: string, host: string): Promise<string | null> {
  const r = await git(cwd, ['-c', 'credential.interactive=false', 'credential', 'fill'], credentialInput(login, undefined, host))
  return r.ok ? (/^password=(.*)$/m.exec(r.out)?.[1] || null) : null
}

/** Token stored for a login, read from the credential helper without prompting. */
export async function getToken(cwd: string, login: string): Promise<string | null> {
  return fill(cwd, login, 'github.com')
}

export function credentialInput(login: string, token?: string, host = 'github.com'): string {
  return `protocol=https\nhost=${host}\nusername=${login}\n${token ? `password=${token}\n` : ''}\n`
}

/** Store / remove the token in whatever credential helper git is configured with (plus its backup). */
export async function storeCredential(cwd: string, login: string, grant: Grant | string): Promise<void> {
  const g = typeof grant === 'string' ? { token: grant } : grant
  const entries: [string, string][] = [['github.com', g.token], [BACKUP_HOST, g.token]]
  if (g.refreshToken) entries.push([REFRESH_HOST, `${g.expiresAt ?? 0}:${g.refreshToken}`])
  for (const [host, secret] of entries) {
    const r = await git(cwd, ['credential', 'approve'], credentialInput(login, secret, host))
    if (!r.ok) throw new Error(r.err || 'git credential approve failed')
  }
  // a sign-in without a refresh token must not leave an older one behind
  if (!g.refreshToken) await git(cwd, ['credential', 'reject'], credentialInput(login, undefined, REFRESH_HOST))
}

/**
 * Renew access tokens that expire within half an hour, using their stored refresh tokens.
 * A refresh token GitHub rejects is dropped; a network error leaves everything for the next try.
 */
export async function renewExpiring(
  cwd: string,
  logins: string[],
  clientId: string,
  f: Fetch = fetch,
  now = Date.now()
): Promise<{ renewed: string[]; failed: string[] }> {
  const renewed: string[] = []
  const failed: string[] = []
  for (const login of logins) {
    const stored = await fill(cwd, login, REFRESH_HOST)
    const m = stored && /^(\d+):(.+)$/.exec(stored)
    if (!m || Number(m[1]) - now > RENEW_BEFORE_MS) continue
    try {
      await storeCredential(cwd, login, await refreshGrant(clientId, m[2], f, now))
      renewed.push(login)
    } catch (err) {
      if (/bad_refresh_token|incorrect_client_credentials|unauthorized/i.test(String((err as Error).message))) {
        await git(cwd, ['credential', 'reject'], credentialInput(login, undefined, REFRESH_HOST))
        failed.push(login)
      }
    }
  }
  return { renewed, failed }
}

export async function removeCredential(cwd: string, login: string): Promise<void> {
  for (const host of ['github.com', BACKUP_HOST, REFRESH_HOST]) await git(cwd, ['credential', 'reject'], credentialInput(login, undefined, host))
}

/** Is there a stored credential for this login? Only asks the helper, never prompts. */
export async function hasCredential(cwd: string, login: string): Promise<boolean> {
  return (await getToken(cwd, login)) !== null
}

/** 'revoked' only when GitHub itself rejects the token; offline or rate limited counts as usable. */
export async function tokenStatus(token: string, f: Fetch = fetch): Promise<'ok' | 'revoked'> {
  try {
    const r = await f(`${API}/user`, { headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` } })
    return r.status === 401 ? 'revoked' : 'ok'
  } catch {
    return 'ok'
  }
}

/**
 * Put back tokens git dropped from github.com, and back up tokens stored before backups existed.
 * A token GitHub no longer accepts is forgotten, so the account really shows as signed out.
 */
export async function restoreCredentials(
  cwd: string,
  logins: string[],
  check: (token: string) => Promise<'ok' | 'revoked'> = tokenStatus
): Promise<{ restored: string[]; revoked: string[] }> {
  const restored: string[] = []
  const revoked: string[] = []
  for (const login of logins) {
    const live = await getToken(cwd, login)
    const backup = await fill(cwd, login, BACKUP_HOST)
    if (live) {
      if (live !== backup) await git(cwd, ['credential', 'approve'], credentialInput(login, live, BACKUP_HOST))
      continue
    }
    if (!backup) continue
    if ((await check(backup)) === 'revoked') {
      await git(cwd, ['credential', 'reject'], credentialInput(login, undefined, BACKUP_HOST))
      revoked.push(login)
      continue
    }
    await git(cwd, ['credential', 'approve'], credentialInput(login, backup))
    restored.push(login)
  }
  return { restored, revoked }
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
