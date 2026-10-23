import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test as base } from '@playwright/test'
import { expect, launch } from './fixtures'
import { startFakeGitHub } from './fakeGitHub'
import { tempRepo } from '../helpers'

const test = base

test('picks an account, lists its repos, clones one with that account and opens it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'gitclient-e2e-clone-'))
  const git = (...a: string[]): string => execFileSync('git', a, { encoding: 'utf8' })
  // "remote" repos are local bare repos the fake API points at
  const bare = (name: string): string => {
    const src = tempRepo()
    src.write('README.md', `# ${name}\n`)
    src.commit(`Init ${name}`)
    const dir = join(root, `${name}.git`)
    git('clone', '-q', '--bare', src.dir, dir)
    src.cleanup()
    return dir
  }
  const game = bare('game')
  const tool = bare('tool')
  const gh = await startFakeGitHub({
    token: 'tok-octo',
    login: 'octo',
    orgs: ['acme', 'locked-org'], // locked-org returns no repos -> shown as restricted
    repos: [
      { owner: 'octo', name: 'game', private: true, description: 'my game', cloneUrl: game },
      { owner: 'acme', name: 'tool', description: 'company tool', cloneUrl: tool }
    ]
  })
  // isolated git config whose credential helper already holds octo's token
  const store = join(root, 'creds')
  writeFileSync(store, 'https://octo:tok-octo@github.com\n')
  writeFileSync(join(root, 'gitconfig'), `[credential]\n\thelper = store --file=${store.replace(/\\/g, '/')}\n[user]\n\tname = T\n\temail = t@x\n`)
  const dest = join(root, 'dest')
  mkdirSync(dest, { recursive: true })
  const start = tempRepo()
  start.write('a.txt', 'a\n')
  start.commit('start')

  const app = await launch(
    start.dir,
    { GITCLIENT_GITHUB_API: gh.url, GIT_CONFIG_GLOBAL: join(root, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' },
    (ud) => {
      writeFileSync(
        join(ud, 'profiles.json'),
        JSON.stringify([{ id: 'p1', label: 'Octo', name: 'Octo', email: 'octo@example.com', username: 'octo', githubLogin: 'octo', match: ['github.com/octo'], color: '#18b7d6' }])
      )
      writeFileSync(join(ud, 'prefs.json'), JSON.stringify({ cloneDir: dest }))
    }
  )
  try {
    const { page } = app
    await page.locator('.repo-btn').click()
    await page.locator('.menu-item', { hasText: 'Clone from GitHub' }).click()
    await expect(page.locator('.acc-pill.on')).toHaveText('@octo')
    await expect(page.locator('.clone-row')).toHaveCount(2)
    await expect(page.locator('.chip.warn')).toContainText('locked-org')
    if (process.env.E2E_SHOT) await page.screenshot({ path: process.env.E2E_SHOT })
    await page.locator('.chip', { hasText: 'acme' }).click()
    await expect(page.locator('.clone-row')).toHaveCount(1)
    await page.locator('.chip', { hasText: 'All' }).click()
    await page.getByPlaceholder('Search repositories').fill('my game')
    await expect(page.locator('.clone-row')).toHaveCount(1)
    await page.locator('.clone-row').getByRole('button', { name: 'Clone', exact: true }).click()
    // opens in a new tab, with the account's identity applied to the clone
    await expect(page.locator('.tab')).toHaveCount(2)
    await expect(page.locator('.tab.active')).toContainText('game')
    await expect(page.locator('.tab-page:visible .g-row').first()).toContainText('Init game')
    const cloned = join(dest, 'game')
    expect(git('-C', cloned, 'config', '--local', 'credential.username').trim()).toBe('octo')
    expect(git('-C', cloned, 'config', '--local', 'user.email').trim()).toBe('octo@example.com')

    // cloning the same repo again just opens the existing checkout
    await page.locator('.tab-page:visible .repo-btn').click()
    await page.locator('.menu-item', { hasText: 'Clone from GitHub' }).click()
    await page.getByPlaceholder('Search repositories').fill('game')
    await page.locator('.clone-row').getByRole('button', { name: 'Clone', exact: true }).click()
    await expect(page.locator('.toast.success').last()).toContainText('Already cloned')
    await expect(page.locator('.tab')).toHaveCount(2)
    expect(app.mainLog.join('')).not.toContain('UNCAUGHT_MAIN')
  } finally {
    await app.close()
    gh.server.close()
    start.cleanup()
    rmSync(root, { recursive: true, force: true })
  }
})
