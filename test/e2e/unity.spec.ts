import { png } from '../helpers'
import { expect, test } from './fixtures'

test.use({
  seed: {
    run(r) {
      r.write('Assets/Player.cs', 'class Player {}\n')
      r.write('Assets/Player.cs.meta', 'guid: 1\n')
      r.write('Assets/hero.png', png(2, 2))
      r.write('Assets/hero.png.meta', 'guid: 2\n')
      r.write('Assets/Enemy.cs.meta', 'guid: 3\n')
      r.commit('Add player')
    }
  }
})

test('Unity .meta files fold into their assets; actions take both', async ({ app, repo }) => {
  const { page } = app
  // commit details: 3 rows for 5 files
  await page.locator('.g-row', { hasText: 'Add player' }).click()
  const commitList = page.locator('.right .file-list')
  await expect(commitList.locator('.file-row')).toHaveCount(3)
  await expect(commitList.locator('.file-row', { hasText: 'Player.cs' }).locator('.meta-badge')).toBeVisible()
  // clicking the badge opens the .meta diff
  await commitList.locator('.file-row', { hasText: 'Player.cs' }).locator('.meta-badge').click()
  await expect(page.locator('.diff-path')).toHaveText('Assets/Player.cs.meta')
  await page.keyboard.press('Escape')

  // working directory: stage the asset row = asset + .meta
  repo.write('Assets/hero.png', png(4, 4))
  repo.write('Assets/hero.png.meta', 'guid: 2\nchanged: 1\n')
  repo.write('Assets/Enemy.cs.meta', 'guid: 3\nchanged: 1\n')
  await page.locator('.g-row.wip').click()
  const unstaged = page.locator('.right .wip-zone').first()
  await expect(unstaged.locator('.file-row')).toHaveCount(2) // hero.png (+meta) and the lone Enemy.cs.meta
  const hero = unstaged.locator('.file-row', { hasText: 'hero.png' })
  await hero.hover()
  await hero.locator('.icon-btn.stage').click()
  await expect.poll(() => repo.sh('diff', '--cached', '--name-only').trim().split('\n')).toEqual(['Assets/hero.png', 'Assets/hero.png.meta'])

  // the .meta toggle shows them separately again
  await page.locator('.right .list-mode button', { hasText: '.meta' }).click()
  await expect(page.locator('.right .wip-zone').nth(1).locator('.file-row')).toHaveCount(2)
  await page.locator('.right .list-mode button', { hasText: '.meta' }).click()
})
