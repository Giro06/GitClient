import { expect, test } from './fixtures'

// After merging/fast-forwarding, several branches and a tag sit on one commit.
test.use({
  seed: {
    run(r) {
      r.write('a.txt', 'a\n')
      r.commit('Initial commit')
      r.sh('switch', '-q', '-c', 'people-to-hole-port')
      r.write('p.txt', 'p\n')
      r.commit('Port step')
      r.sh('branch', '-f', 'main', 'people-to-hole-port')
      r.sh('tag', 'v0.3')
    }
  }
})

test('several refs on one commit: a readable label, a count, and all names on hover', async ({ app }) => {
  const { page } = app
  const row = page.locator('.g-row', { hasText: 'Port step' })
  const cell = row.locator('.g-refs')
  // the checked-out branch is the visible one, fully readable (not squeezed by the others)
  await expect(cell.locator('.pill.current .pill-label')).toHaveText('people-to-hole-port')
  const label = cell.locator('.pill.current .pill-label')
  expect(await label.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await expect(cell.locator('.pill.more')).toHaveText('+2')
  // hovering lists every ref at full length
  await cell.hover()
  const pop = row.locator('.refs-pop')
  await expect(pop.locator('.pill-label')).toHaveText(['people-to-hole-port', 'main', 'v0.3'])
  // and they are real labels: right-click main in the list opens main's menu
  await pop.locator('.pill', { hasText: /^main/ }).click({ button: 'right' })
  await expect(page.locator('.menu-item', { hasText: 'Checkout main' })).toBeVisible()
  await page.keyboard.press('Escape')
})
