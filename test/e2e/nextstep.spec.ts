import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, MOD } from './fixtures'

test('the next-step button walks a whole cycle: publish, commit, push, pull, resolve', async ({ app, repo }) => {
  const { page } = app
  const btn = page.locator('.tab-page:visible .next-step')
  const bare = mkdtempSync(join(tmpdir(), 'gitclient-ns-remote-'))
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare])
  repo.sh('remote', 'add', 'origin', bare)

  await expect(btn).toHaveText('Publish main')
  await btn.click()
  await expect(btn).toHaveText('Up to date')
  await expect(btn).toBeDisabled()

  repo.write('readme.md', 'changed\n')
  await expect(btn).toHaveText('Commit 1 change')
  await btn.click()
  await expect(page.locator('.tab-page:visible .commit-subject')).toBeFocused()
  await page.keyboard.type('Change readme')
  await page.keyboard.press(`${MOD}+Shift+Enter`) // stage all + commit
  await expect(btn).toHaveText('Push ↑1')
  await btn.click()
  await expect(btn).toHaveText('Up to date')

  // someone else pushes a conflicting change
  const other = mkdtempSync(join(tmpdir(), 'gitclient-ns-other-'))
  execFileSync('git', ['clone', '-q', bare, other])
  execFileSync('git', ['-C', other, '-c', 'user.name=O', '-c', 'user.email=o@x', 'commit', '-q', '--allow-empty', '-m', 'Theirs'])
  execFileSync('git', ['-C', other, 'push', '-q'])
  await page.locator('.tb-btn', { hasText: 'Fetch' }).click()
  await expect(btn).toHaveText('Pull ↓1')
  await btn.click()
  await expect(btn).toHaveText('Up to date')
  expect(repo.sh('log', '-1', '--format=%s').trim()).toBe('Theirs')

  // a conflict puts "resolve" first and opens the merge tool
  repo.sh('switch', '-q', '-c', 'side')
  repo.write('readme.md', 'side\n')
  repo.commit('Side')
  repo.sh('switch', '-q', 'main')
  repo.write('readme.md', 'main\n')
  repo.commit('Main')
  try {
    repo.sh('merge', 'side')
  } catch {
    /* conflict expected */
  }
  await expect(btn).toHaveText('Resolve 1 conflict')
  await btn.click()
  await expect(page.locator('.merge-tool')).toBeVisible()
})
