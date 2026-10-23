import { png } from '../helpers'
import { expect, test } from './fixtures'

test.use({
  seed: {
    run(r) {
      r.write('Assets/hero.png', png(2, 2))
      r.commit('Hero sprite')
      r.write('Assets/hero.png', png(6, 4, [0, 200, 0, 255]))
      r.commit('Bigger hero')
    }
  }
})

test('textures diff as images: side by side with sizes, and a swipe view', async ({ app }) => {
  const { page } = app
  await page.locator('.g-row', { hasText: 'Bigger hero' }).click()
  await page.locator('.file-row', { hasText: 'hero.png' }).click()
  const diff = page.locator('.img-diff')
  await expect(diff.locator('.img-pane.before .img-cap')).toContainText('2×2')
  await expect(diff.locator('.img-pane.after .img-cap')).toContainText('6×4')
  await diff.getByRole('button', { name: 'Swipe', exact: true }).click()
  await expect(diff.locator('.swipe-stage img')).toHaveCount(2)
  // a newly added image has no "before"
  await page.keyboard.press('Escape')
  await page.locator('.g-row', { hasText: 'Hero sprite' }).click()
  await page.locator('.file-row', { hasText: 'hero.png' }).click()
  await expect(page.locator('.img-pane.before .img-cap')).toContainText('(none)')
  await expect(page.locator('.img-diff').getByRole('button', { name: 'Swipe', exact: true })).toBeDisabled()
})
