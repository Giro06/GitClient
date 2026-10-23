import { execFileSync } from 'node:child_process'
import { expect, test } from './fixtures'

const hasLfs = (() => {
  try {
    execFileSync('git', ['lfs', 'version'])
    return true
  } catch {
    return false
  }
})()

test.use({
  seed: {
    run(r) {
      r.write('Assets/hero.psd', 'layers\n')
      r.commit('Add art')
    }
  }
})

test('track a file type with LFS from the file menu; the LFS section appears', async ({ app, repo }) => {
  test.skip(!hasLfs, 'git-lfs not installed')
  const { page } = app
  repo.sh('lfs', 'install', '--local')
  await page.locator('.g-row', { hasText: 'Add art' }).click()
  await page.locator('.file-row', { hasText: 'hero.psd' }).click({ button: 'right' })
  await page.locator('.menu-item', { hasText: 'Track *.psd with LFS' }).click()
  await expect.poll(() => repo.sh('lfs', 'track')).toContain('*.psd')
  const section = page.locator('.sb-section', { has: page.locator('.sb-header', { hasText: 'LFS' }) })
  await expect(section.locator('.sb-item', { hasText: '*.psd' })).toBeVisible()
  // once tracked, the file menu offers a lock instead
  await page.locator('.file-row', { hasText: 'hero.psd' }).click({ button: 'right' })
  await expect(page.locator('.menu-item', { hasText: 'Lock file (LFS)' })).toBeVisible()
  await page.keyboard.press('Escape')
})
