import { expect, test } from './fixtures'

test.use({
  seed: {
    run(r) {
      r.write('Player.cs', 'public class Player {}\n')
      r.write('blob.asset', `data: ${'0'.repeat(1500)}\n`)
      r.commit('Add player')
    }
  }
})

test('theme switches live, density changes the graph rows', async ({ app }) => {
  const { page } = app
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.locator('.appearance-btn').click()
  await page.locator('.menu-item', { hasText: 'Light' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(255, 255, 255)')
  await page.locator('.appearance-btn').click()
  await page.locator('.menu-item', { hasText: 'Compact' }).click()
  await page.locator('.g-row').first().waitFor()
  expect((await page.locator('.g-row').first().boundingBox())!.height).toBe(25)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light') // remembered across the reload
})

test('code diffs are syntax highlighted; huge lines are cut until expanded', async ({ app }) => {
  const { page } = app
  await page.locator('.g-row', { hasText: 'Add player' }).click()
  await page.locator('.file-row', { hasText: 'Player.cs' }).click()
  await expect(page.locator('.dl .code .hljs-keyword').first()).toHaveText('public')
  await page.keyboard.press('Escape')
  await page.locator('.file-row', { hasText: 'blob.asset' }).click()
  const more = page.locator('.long-more')
  await expect(more).toContainText('more characters')
  const before = await page.locator('.dl .code').first().innerText()
  await more.click()
  await expect(page.locator('.long-more')).toHaveCount(0)
  expect((await page.locator('.dl .code').first().innerText()).length).toBeGreaterThan(before.length + 1000)
})
