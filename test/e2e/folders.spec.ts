import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './fixtures'

test.use({
  seed: {
    run(r) {
      r.write('a.txt', 'a\n')
      r.commit('Initial commit')
      for (const b of ['cpi', 'cpi-voxel', 'cpi-gummy-snake', 'cut-slit', 'levels/pipeline']) r.sh('branch', b)
    }
  }
})

async function drag(page: Page, from: Locator, to: Locator): Promise<void> {
  const dt = await page.evaluateHandle(() => new DataTransfer())
  await from.dispatchEvent('dragstart', { dataTransfer: dt })
  await to.dispatchEvent('dragenter', { dataTransfer: dt })
  await to.dispatchEvent('dragover', { dataTransfer: dt })
  await to.dispatchEvent('drop', { dataTransfer: dt })
  await from.dispatchEvent('dragend', { dataTransfer: dt })
}

test('branch folders: group by prefix, drag in and out, rename; branch names never change', async ({ app, repo }) => {
  const { page } = app
  const sb = page.locator('.tab-page:visible .sidebar')
  const local = sb.locator('.sb-section').first()
  const item = (name: string): Locator => local.locator('.sb-item', { hasText: new RegExp(`^${name}$`) })
  const folder = (name: string): Locator => local.locator('.sb-folder', { hasText: new RegExp(`^▾${name}$`) })

  // one click: the cpi-… branches go into a "cpi" folder
  await local.locator('.sb-header').click({ button: 'right' })
  await page.locator('.menu-item', { hasText: 'Group by name prefix' }).click()
  await expect(folder('cpi')).toBeVisible()
  const cpiItems = folder('cpi').locator('xpath=..').locator('.sb-item .sb-label')
  await expect(cpiItems).toHaveText(['cpi', 'cpi-gummy-snake', 'cpi-voxel'])

  // drag another branch into the folder, and one back out onto the LOCAL header
  await drag(page, item('cut-slit'), folder('cpi'))
  await expect(cpiItems).toHaveText(['cpi', 'cpi-gummy-snake', 'cpi-voxel', 'cut-slit'])
  await drag(page, item('cpi-voxel'), local.locator('.sb-header'))
  await expect(cpiItems).toHaveText(['cpi', 'cpi-gummy-snake', 'cut-slit'])

  // rename the folder; the real "levels/" folder keeps working beside it
  await folder('cpi').click({ button: 'right' })
  await page.locator('.menu-item', { hasText: 'Rename folder' }).click()
  await page.getByLabel('Folder name').fill('ads/cpi')
  await page.locator('.modal button.primary').click()
  await expect(folder('ads')).toBeVisible()
  await expect(folder('levels')).toBeVisible()

  // purely visual: git still has the same branch names, and the grouping is saved per repo
  expect(repo.sh('branch', '--format=%(refname:short)').trim().split('\n').sort()).toEqual(['cpi', 'cpi-gummy-snake', 'cpi-voxel', 'cut-slit', 'levels/pipeline', 'main'])
  await expect
    .poll(() => {
      try {
        return JSON.parse(readFileSync(join(app.userData, 'prefs.json'), 'utf8'))[`branchFolders:${repo.dir}`]?.assign?.['head:cut-slit']
      } catch {
        return undefined // written 300 ms after the change
      }
    })
    .toBe('ads/cpi')
})
