import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ciState, createPull, credentialInput, diagnoseRepoAccess, listPulls, listRepos, fetchUser, hasCredential, getToken, parseGitHubRemote, pollForToken, removeCredential, refreshGrant, renewExpiring, restoreCredentials, startDeviceFlow, storeCredential, tokenStatus } from '../src/main/github'
import { git } from '../src/main/git'

/** Fake fetch answering from a queue of [urlPart, body, status?]. */
function fakeFetch(queue: [string, unknown, number?, Record<string, string>?][]): typeof fetch & { calls: string[] } {
  const calls: string[] = []
  const f = (async (url: string) => {
    calls.push(String(url))
    const next = queue.shift()
    if (!next || !String(url).includes(next[0])) throw new Error(`unexpected request ${url}`)
    const headers = new Headers(next[3] ?? {})
    return { ok: (next[2] ?? 200) < 400, status: next[2] ?? 200, headers, json: async () => next[1] } as Response
  }) as typeof fetch & { calls: string[] }
  f.calls = calls
  return f
}

const noSleep = async (): Promise<void> => {}

describe('github device flow', () => {
  it('starts the flow', async () => {
    const f = fakeFetch([['/login/device/code', { device_code: 'D', user_code: 'ABCD-1234', verification_uri: 'https://github.com/login/device', interval: 5, expires_in: 900 }]])
    expect(await startDeviceFlow('cid', f)).toEqual({ deviceCode: 'D', userCode: 'ABCD-1234', verificationUri: 'https://github.com/login/device', interval: 5, expiresIn: 900 })
  })

  it('surfaces a bad client id', async () => {
    const f = fakeFetch([['/login/device/code', { error: 'device_flow_disabled', error_description: 'Device Flow must be explicitly enabled' }, 400]])
    await expect(startDeviceFlow('cid', f)).rejects.toThrow('Device Flow must be explicitly enabled')
  })

  it('polls through pending and slow_down until a token arrives', async () => {
    const f = fakeFetch([
      ['/login/oauth/access_token', { error: 'authorization_pending' }],
      ['/login/oauth/access_token', { error: 'slow_down', interval: 10 }],
      ['/login/oauth/access_token', { access_token: 'gho_x' }]
    ])
    const dc = { deviceCode: 'D', userCode: 'U', verificationUri: '', interval: 5, expiresIn: 900 }
    expect(await pollForToken('cid', dc, () => false, f, noSleep)).toEqual({ token: 'gho_x' })
    expect(f.calls).toHaveLength(3)
  })

  it('stops when cancelled or denied', async () => {
    const dc = { deviceCode: 'D', userCode: 'U', verificationUri: '', interval: 5, expiresIn: 900 }
    await expect(pollForToken('cid', dc, () => true, fakeFetch([]), noSleep)).rejects.toThrow('cancelled')
    const denied = fakeFetch([['/login/oauth/access_token', { error: 'access_denied', error_description: 'denied by user' }]])
    await expect(pollForToken('cid', dc, () => false, denied, noSleep)).rejects.toThrow('denied by user')
  })

  it('falls back to the primary email, then the noreply address', async () => {
    const withEmails = fakeFetch([
      ['/user', { login: 'octo', id: 1, name: null, email: null }],
      ['/user/emails', [{ email: 'a@x.com', primary: false }, { email: 'p@x.com', primary: true }]],
      ['/user/orgs', [{ login: 'ChefGameStudio' }]]
    ])
    expect(await fetchUser('t', withEmails)).toEqual({ login: 'octo', name: 'octo', email: 'p@x.com', orgs: ['chefgamestudio'] })
    const none = fakeFetch([
      ['/user', { login: 'octo', id: 7, name: 'Octo Cat', email: null }],
      ['/user/emails', []],
      ['/user/orgs', []]
    ])
    expect((await fetchUser('t', none)).email).toBe('7+octo@users.noreply.github.com')
  })
})

describe('github repo listing', () => {
  const repo = (owner: string, name: string, extra = {}) => ({
    full_name: `${owner}/${name}`, name, owner: { login: owner }, private: false, fork: false, archived: false,
    description: null, pushed_at: '2026-10-01T00:00:00Z', clone_url: `https://github.com/${owner}/${name}.git`, ssh_url: `git@github.com:${owner}/${name}.git`, ...extra
  })
  it('follows Link pagination and maps fields', async () => {
    const f = fakeFetch([
      ['/user/repos?per_page=100', [repo('octo', 'a', { private: true })], 200, { link: '<https://api.github.com/user/repos?page=2>; rel="next", <https://api.github.com/user/repos?page=2>; rel="last"' }],
      ['/user/repos?page=2', [repo('acme', 'b', { fork: true, description: 'tool' })]]
    ])
    const list = await listRepos('t', f)
    expect(list.map((r) => r.fullName)).toEqual(['octo/a', 'acme/b'])
    expect(list[0]).toMatchObject({ owner: 'octo', private: true, description: '', cloneUrl: 'https://github.com/octo/a.git' })
    expect(list[1]).toMatchObject({ fork: true, description: 'tool' })
  })

  it('fails loudly on API errors', async () => {
    await expect(listRepos('t', fakeFetch([['/user/repos', { message: 'Bad credentials' }, 401]]))).rejects.toThrow('GitHub 401')
  })
})

describe('github repo access diagnosis', () => {
  it('parses github remotes', () => {
    expect(parseGitHubRemote('https://github.com/chefgamestudio/SlitherDown.git')).toEqual({ owner: 'chefgamestudio', repo: 'SlitherDown' })
    expect(parseGitHubRemote('git@github.com:Giro06/GitClient.git')).toEqual({ owner: 'Giro06', repo: 'GitClient' })
    expect(parseGitHubRemote('https://gitlab.com/a/b.git')).toBeNull()
  })

  it('recognises OAuth App restrictions, SSO, plain 404 and success', async () => {
    const restricted = fakeFetch([['/repos/org/r', { message: 'Although you appear to have the correct authorization credentials, the `org` organization has enabled OAuth App access restrictions' }, 403]])
    expect(await diagnoseRepoAccess('t', 'org', 'r', restricted)).toEqual({ kind: 'oauth-restricted', org: 'org' })
    const sso = fakeFetch([['/repos/org/r', { message: 'Resource protected by organization SAML enforcement.' }, 403, { 'X-GitHub-SSO': 'required; url=https://github.com/orgs/org/sso?authorization_request=abc' }]])
    expect(await diagnoseRepoAccess('t', 'org', 'r', sso)).toEqual({ kind: 'sso-required', url: 'https://github.com/orgs/org/sso?authorization_request=abc' })
    expect(await diagnoseRepoAccess('t', 'org', 'r', fakeFetch([['/repos/org/r', { message: 'Not Found' }, 404]]))).toEqual({ kind: 'no-access' })
    expect(await diagnoseRepoAccess('t', 'org', 'r', fakeFetch([['/repos/org/r', { id: 1 }]]))).toEqual({ kind: 'ok' })
  })
})

describe('github credentials go to git\'s credential helper', () => {
  // Isolate from the real keychain: a throwaway global config using the plain-file `store` helper.
  const dir = mkdtempSync(join(tmpdir(), 'gitclient-cred-'))
  const store = join(dir, 'creds')
  const saved = { g: process.env.GIT_CONFIG_GLOBAL, s: process.env.GIT_CONFIG_NOSYSTEM }
  beforeAll(() => {
    writeFileSync(join(dir, 'gitconfig'), `[credential]\n\thelper = store --file=${store.replace(/\\/g, '/')}\n`)
    process.env.GIT_CONFIG_GLOBAL = join(dir, 'gitconfig')
    process.env.GIT_CONFIG_NOSYSTEM = '1'
  })
  afterAll(() => {
    process.env.GIT_CONFIG_GLOBAL = saved.g
    process.env.GIT_CONFIG_NOSYSTEM = saved.s
    rmSync(dir, { recursive: true, force: true })
  })

  it('formats the credential protocol input', () => {
    expect(credentialInput('octo', 'tok')).toBe('protocol=https\nhost=github.com\nusername=octo\npassword=tok\n\n')
  })

  it('stores two accounts side by side and removes one', async () => {
    await storeCredential(dir, 'work-acc', 'tok1')
    await storeCredential(dir, 'home-acc', 'tok2')
    expect(readFileSync(store, 'utf8')).toContain('work-acc:tok1@github.com')
    expect(await hasCredential(dir, 'work-acc')).toBe(true)
    expect(await hasCredential(dir, 'home-acc')).toBe(true)
    await removeCredential(dir, 'work-acc')
    expect(await hasCredential(dir, 'work-acc')).toBe(false)
    expect(await hasCredential(dir, 'home-acc')).toBe(true)
  })

  // What git itself does when a remote answers 401: erase the credential it used.
  const gitRejects = (login: string): Promise<unknown> => git(dir, ['credential', 'reject'], credentialInput(login))

  it('puts back a token git erased after a 401, without asking the user to sign in again', async () => {
    await storeCredential(dir, 'daily', 'tok-d')
    await gitRejects('daily')
    expect(await hasCredential(dir, 'daily')).toBe(false)
    expect(await restoreCredentials(dir, ['daily'], async () => 'ok')).toEqual({ restored: ['daily'], revoked: [] })
    expect(await getToken(dir, 'daily')).toBe('tok-d')
  })

  it('forgets a token GitHub revoked instead of restoring it', async () => {
    await storeCredential(dir, 'gone', 'tok-g')
    await gitRejects('gone')
    expect(await restoreCredentials(dir, ['gone'], async () => 'revoked')).toEqual({ restored: [], revoked: ['gone'] })
    expect(await hasCredential(dir, 'gone')).toBe(false)
    expect(await restoreCredentials(dir, ['gone'], async () => 'ok')).toEqual({ restored: [], revoked: [] })
  })

  it('backs up a token stored before backups existed', async () => {
    await git(dir, ['credential', 'approve'], credentialInput('old', 'tok-o'))
    await restoreCredentials(dir, ['old'], async () => 'ok')
    await gitRejects('old')
    expect((await restoreCredentials(dir, ['old'], async () => 'ok')).restored).toEqual(['old'])
    expect(await getToken(dir, 'old')).toBe('tok-o')
  })

  it('signing out removes the backup too', async () => {
    await storeCredential(dir, 'leaver', 'tok-l')
    await removeCredential(dir, 'leaver')
    expect(await restoreCredentials(dir, ['leaver'], async () => 'ok')).toEqual({ restored: [], revoked: [] })
    expect(await hasCredential(dir, 'leaver')).toBe(false)
  })

  it('keeps the refresh token and expiry from a device-flow sign-in', async () => {
    const f = fakeFetch([['/login/oauth/access_token', { access_token: 'at', refresh_token: 'rt', expires_in: 28800, refresh_token_expires_in: 15897600 }]])
    const g = await pollForToken('cid', { deviceCode: 'D', userCode: 'U', verificationUri: '', interval: 5, expiresIn: 900 }, () => false, f, noSleep)
    expect(g).toMatchObject({ token: 'at', refreshToken: 'rt' })
    expect(g.expiresAt! - Date.now()).toBeGreaterThan(28700 * 1000)
  })

  it('renews an 8-hour token with its refresh token before it lapses', async () => {
    const now = 1_000_000_000_000
    await storeCredential(dir, 'exp', { token: 'old-at', refreshToken: 'rt1', expiresAt: now + 10 * 60 * 1000 })
    const f = fakeFetch([['/login/oauth/access_token', { access_token: 'new-at', refresh_token: 'rt2', expires_in: 28800 }]])
    expect(await renewExpiring(dir, ['exp'], 'cid', f, now)).toEqual({ renewed: ['exp'], failed: [] })
    expect(await getToken(dir, 'exp')).toBe('new-at')
    // the rotated refresh token is the one used next time
    const f2 = fakeFetch([['/login/oauth/access_token', { access_token: 'newer-at', refresh_token: 'rt3', expires_in: 28800 }]])
    expect(await renewExpiring(dir, ['exp'], 'cid', f2, now + 8 * 3600 * 1000)).toEqual({ renewed: ['exp'], failed: [] })
    expect(await getToken(dir, 'exp')).toBe('newer-at')
  })

  it('leaves tokens that are not near expiry, and non-expiring ones, alone', async () => {
    const now = 1_000_000_000_000
    await storeCredential(dir, 'fresh', { token: 'at', refreshToken: 'rt', expiresAt: now + 5 * 3600 * 1000 })
    await storeCredential(dir, 'forever', 'tok')
    expect(await renewExpiring(dir, ['fresh', 'forever'], 'cid', fakeFetch([]), now)).toEqual({ renewed: [], failed: [] })
  })

  it('drops a refresh token GitHub rejects, keeps it on a network error', async () => {
    const now = 1_000_000_000_000
    await storeCredential(dir, 'net', { token: 'at', refreshToken: 'rt', expiresAt: now })
    const offline = (async () => { throw new Error('offline') }) as unknown as typeof fetch
    expect(await renewExpiring(dir, ['net'], 'cid', offline, now)).toEqual({ renewed: [], failed: [] })
    const bad = fakeFetch([['/login/oauth/access_token', { error: 'bad_refresh_token' }]])
    expect(await renewExpiring(dir, ['net'], 'cid', bad, now)).toEqual({ renewed: [], failed: ['net'] })
    expect(await renewExpiring(dir, ['net'], 'cid', fakeFetch([]), now)).toEqual({ renewed: [], failed: [] })
  })

  it('sends only client id and refresh token when refreshing', async () => {
    let body = ''
    const f = (async (_u: string, init: RequestInit) => ((body = String(init.body)), { status: 200, json: async () => ({ access_token: 'a', refresh_token: 'b', expires_in: 10 }) })) as unknown as typeof fetch
    expect(await refreshGrant('cid', 'rt', f, 0)).toEqual({ token: 'a', refreshToken: 'b', expiresAt: 10000 })
    expect(JSON.parse(body)).toEqual({ client_id: 'cid', grant_type: 'refresh_token', refresh_token: 'rt' })
  })

  it('treats only a 401 from GitHub as revoked', async () => {
    expect(await tokenStatus('t', fakeFetch([['/user', { message: 'Bad credentials' }, 401]]))).toBe('revoked')
    expect(await tokenStatus('t', fakeFetch([['/user', { login: 'x' }]]))).toBe('ok')
    expect(await tokenStatus('t', (async () => { throw new Error('offline') }) as unknown as typeof fetch)).toBe('ok')
  })
})

describe('pull requests', () => {
  it('rolls check runs up into one CI state', () => {
    expect(ciState([])).toBeNull()
    expect(ciState([{ status: 'completed', conclusion: 'success' }, { status: 'completed', conclusion: 'skipped' }])).toBe('success')
    expect(ciState([{ status: 'in_progress', conclusion: null }, { status: 'completed', conclusion: 'success' }])).toBe('pending')
    expect(ciState([{ status: 'in_progress', conclusion: null }, { status: 'completed', conclusion: 'failure' }])).toBe('failure')
  })

  it('lists open PRs with their CI state', async () => {
    const f = fakeFetch([
      ['/repos/o/r/pulls', [{ number: 7, title: 'Add dash', user: { login: 'ozan' }, head: { ref: 'feature/dash', sha: 'abc', repo: { full_name: 'o/r' } }, base: { ref: 'main' }, draft: false, html_url: 'https://github.com/o/r/pull/7', updated_at: '2026-10-01' }]],
      ['/repos/o/r/commits/abc/check-runs', { check_runs: [{ status: 'completed', conclusion: 'failure' }] }]
    ])
    expect(await listPulls('t', 'o', 'r', f)).toEqual([
      { number: 7, title: 'Add dash', author: 'ozan', head: 'feature/dash', headSha: 'abc', headRepo: 'o/r', base: 'main', draft: false, url: 'https://github.com/o/r/pull/7', updatedAt: '2026-10-01', ci: 'failure' }
    ])
  })

  it('creates a PR and surfaces GitHub validation errors', async () => {
    const ok = fakeFetch([['/repos/o/r/pulls', { number: 8, html_url: 'https://github.com/o/r/pull/8' }, 201]])
    expect(await createPull('t', 'o', 'r', { title: 'x', body: '', head: 'f', base: 'main', draft: false }, ok)).toEqual({ number: 8, url: 'https://github.com/o/r/pull/8' })
    const bad = fakeFetch([['/repos/o/r/pulls', { message: 'Validation Failed', errors: [{ message: 'A pull request already exists for o:f.' }] }, 422]])
    await expect(createPull('t', 'o', 'r', { title: 'x', body: '', head: 'f', base: 'main', draft: false }, bad)).rejects.toThrow('A pull request already exists')
  })
})
