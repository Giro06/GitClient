import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './fixtures'

test.use({
  seed: {
    run(r) {
      r.write('readme.md', '# x\n')
      r.commit('Initial commit')
      for (const d of ['Assets/Scripts/UI', 'Assets/Art']) mkdirSync(join(r.dir, d), { recursive: true })
      r.write('Assets/Scripts/UI/Menu.cs', 'a\n')
      r.write('Assets/Scripts/UI/Hud.cs', 'b\n')
      r.write('Assets/Art/logo.txt', 'c\n')
      r.write('top.txt', 'd\n')
      r.commit('Add UI')
    }
  }
})

test('file lists switch between paths and a folder tree, everywhere, and folders collapse', async ({ app, repo }) => {
  const { page } = app
  await page.locator('.g-row', { hasText: 'Add UI' }).click()
  const list = page.locator('.right .file-list')
  await expect(list.locator('.file-row')).toHaveCount(4)
  await page.locator('.right .list-mode button').nth(1).click() // tree
  await expect(list.locator('.file-folder .file-folder-name')).toHaveText(['Assets', 'Art', 'Scripts/UI']) // single-child chain compacted
  await expect(list.locator('.file-row .fname')).toHaveText(['logo.txt', 'Hud.cs', 'Menu.cs', 'top.txt'])
  await list.locator('.file-folder', { hasText: 'Assets' }).first().click()
  await expect(list.locator('.file-row')).toHaveCount(1) // only top.txt outside Assets
  // the choice applies to the working-directory lists too
  repo.write('Assets/Art/new.txt', 'n\n')
  await page.locator('.g-row.wip').click()
  await expect(page.locator('.right .file-folder').first()).toBeVisible()
  await page.locator('.right .list-mode button').first().click() // back to paths
  await expect(page.locator('.right .file-folder')).toHaveCount(0)
})
