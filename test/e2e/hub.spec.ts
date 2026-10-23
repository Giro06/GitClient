import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test as base } from '@playwright/test'
import { startFakeGitHub } from './fakeGitHub'
import { expect, launch, MOD } from './fixtures'

const test = base

test('repo hub lists local and GitHub repos, opens and clones them', async () => {
  const root = mkdtempSync(join(tmpdir(), 'gitclient-hub-'))
  const g = (...a: string[]): string => execFileSync('git', a, { encoding: 'utf8' })
  const mk = (rel: string, remote?: string): string => {
    const dir = join(root, 'code', rel)
    mkdirSync(dir, { recursive: true })
    g('init', '-q', '-b', 'main', dir)
    g('-C', dir, '-c', 'user.name=T', '-c', 'user.email=t@x', 'commit', '-q', '--allow-empty', '-m', 'init')
    if (remote) g('-C', dir, 'remote', 'add', 'origin', remote)
    return dir
  }
  // a bare repo the fake GitHub hands out for cloning
  const bareSrc = mk('src-for-bare')
  const bare = join(root, 'gamma.git')
  g('clone', '-q', '--bare', bareSrc, bare)
  rmSync(bareSrc, { recursive: true, force: true })
  mk('Alpha', 'https://github.com/chef/alpha.git')
  mk('Studio/Beta')
  const gh = await startFakeGitHub({
    token: 'tok',
    login: 'chef',
    orgs: [],
    repos: [
      { owner: 'chef', name: 'alpha', cloneUrl: 'https://github.com/chef/alpha.git' },
      { owner: 'chef', name: 'gamma', description: 'not cloned yet', cloneUrl: bare }
    ]
  })
  const store = join(root, 'creds')
  writeFileSync(store, 'https://chef:tok@github.com\n')
  writeFileSync(join(root, 'gitconfig'), `[credential]\n\thelper = store --file=${store.replace(/\\/g, '/')}\n[user]\n\tname = T\n\temail = t@x\n`)
  mkdirSync(join(root, 'dest'))
  const app = await launch(
    '',
    { GITCLIENT_SCAN_ROOTS: join(root, 'code'), GITCLIENT_GITHUB_API: gh.url, GIT_CONFIG_GLOBAL: join(root, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' },
    (ud) => {
      writeFileSync(join(ud, 'profiles.json'), JSON.stringify([{ id: 'p', label: 'Chef', name: 'T', email: 't@x', username: 'chef', githubLogin: 'chef', match: [], color: '#18b7d6' }]))
      writeFileSync(join(ud, 'prefs.json'), JSON.stringify({ cloneDir: join(root, 'dest') }))
    }
  )
  try {
    const { page } = app
    // the new-tab page is the hub
    const hub = page.locator('.welcome-hub')
    await expect(hub.locator('.hub-row')).toHaveCount(3)
    // alpha is both local and on GitHub: one row, showing both
    await expect(hub.locator('.hub-row', { hasText: 'Alpha' })).toContainText('chef/alpha')
    await expect(hub.locator('.hub-row', { hasText: 'gamma' }).getByRole('button', { name: 'Clone', exact: true })).toBeVisible()
    await hub.getByPlaceholder(/Find a repository/).fill('beta')
    await expect(hub.locator('.hub-row')).toHaveCount(1)
    await hub.getByPlaceholder(/Find a repository/).press('Enter')
    await expect(page.locator('.tab.active')).toContainText('Beta')
    // the drawer (⌘⇧O) clones a GitHub-only repo and opens it in a new tab
    await page.keyboard.press(`${MOD}+Shift+o`)
    const drawer = page.locator('.hub-drawer')
    await expect(drawer.locator('.hub-row', { hasText: 'Beta' })).toContainText('open')
    await drawer.locator('.hub-row', { hasText: 'gamma' }).getByRole('button', { name: 'Clone', exact: true }).click()
    await expect(page.locator('.tab.active')).toContainText('gamma')
    await expect(page.locator('.tab')).toHaveCount(2)
    expect(g('-C', join(root, 'dest', 'gamma'), 'config', 'credential.username').trim()).toBe('chef')
    expect(app.mainLog.join('')).not.toContain('UNCAUGHT_MAIN')
  } finally {
    await app.close()
    gh.server.close()
    rmSync(root, { recursive: true, force: true })
  }
})
