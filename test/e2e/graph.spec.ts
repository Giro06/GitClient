import { expect, test } from './fixtures'

test.use({
  seed: {
    run(r) {
      r.write('a.txt', '1\n')
      r.commit('Initial commit')
      r.sh('switch', '-q', '-c', 'feature/inventory')
      r.write('b.txt', 'inv\n')
      r.commit('Inventory grid')
      r.sh('switch', '-q', 'main')
      r.write('c.txt', 'cam\n')
      r.commit('Fix camera')
      r.sh('merge', '-q', '--no-ff', 'feature/inventory', '-m', 'Merge feature/inventory')
      r.sh('tag', 'v0.1')
    }
  }
})

test('draws the commit graph with lanes, pills and the sidebar', async ({ app }) => {
  const { page } = app
  await expect(app.rows()).toHaveCount(4)
  await expect(page.locator('.g-row').first().locator('.g-msg')).toHaveText('Merge feature/inventory')
  // the feature commit sits in its own lane, to the right of main
  const mainX = await page.locator('.g-row', { hasText: 'Fix camera' }).locator('svg circle').first().getAttribute('cx')
  const featX = await page.locator('.g-row', { hasText: 'Inventory grid' }).locator('svg circle').first().getAttribute('cx')
  expect(Number(featX)).toBeGreaterThan(Number(mainX))
  // merge commit node is the small dot; it has two outgoing segments
  await expect(page.locator('.g-row').first().locator('.g-svg path')).toHaveCount(2)
  // pills: current branch + tag on the merge commit
  await expect(page.locator('.g-row').first().locator('.pill.current')).toContainText('main')
  // the tag shares the row: it is behind "+1" and shown in full on hover
  await expect(page.locator('.g-row').first().locator('.pill.more')).toHaveText('+1')
  await page.locator('.g-row').first().locator('.g-refs').hover()
  await expect(page.locator('.g-row').first().locator('.refs-pop .pill.tag')).toContainText('v0.1')
  // sidebar tree groups feature/*
  await expect(page.locator('.sb-folder', { hasText: 'feature' })).toBeVisible()
  await expect(page.locator('.sb-item.current')).toContainText('main')
})

test('selecting a commit shows details and its diff', async ({ app }) => {
  const { page } = app
  await page.locator('.g-row', { hasText: 'Inventory grid' }).click()
  await expect(page.locator('.cp-subject')).toHaveText('Inventory grid')
  await page.locator('.file-row', { hasText: 'b.txt' }).click()
  await expect(page.locator('.diff-path')).toHaveText('b.txt')
  await expect(page.locator('.dl.add .code')).toHaveText('inv')
  await page.keyboard.press('Escape')
})

test('search dims non-matching rows and keyboard moves selection', async ({ app }) => {
  const { page } = app
  await page.getByPlaceholder('Search commits (⌘F)').fill('camera')
  await expect(page.locator('.g-row.dim')).toHaveCount(3)
  await page.getByPlaceholder('Search commits (⌘F)').press('Enter')
  await expect(page.locator('.g-row.selected')).toContainText('Fix camera')
  await page.getByPlaceholder('Search commits (⌘F)').fill('')
  await page.locator('.graph').focus()
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('.g-row.selected')).toContainText('Inventory grid')
})

test('checkout by double-clicking a branch in the sidebar', async ({ app, repo }) => {
  const { page } = app
  await page.locator('.sb-item', { hasText: 'inventory' }).dblclick()
  await expect(page.locator('.sb-item.current')).toContainText('inventory')
  expect(repo.sh('branch', '--show-current').trim()).toBe('feature/inventory')
})

test('switching language re-renders in Turkish', async ({ app }) => {
  const { page } = app
  await page.locator('.lang-switch button', { hasText: 'TR' }).click()
  await page.locator('.app').first().waitFor()
  await expect(page.getByPlaceholder("Commit'lerde ara (⌘F)")).toBeVisible()
  await page.locator('.lang-switch button', { hasText: 'EN' }).click()
})

test('file history lists commits with diffs and blame attributes lines', async ({ app }) => {
  const { page } = app
  await page.locator('.g-row', { hasText: 'Inventory grid' }).click()
  await page.locator('.file-row', { hasText: 'b.txt' }).click({ button: 'right' })
  await page.locator('.menu-item', { hasText: 'File history' }).click()
  await expect(page.locator('.fh-item')).toHaveCount(1)
  await expect(page.locator('.fh-diff .dl.add .code')).toHaveText('inv')
  await page.locator('.seg-tabs button', { hasText: 'Blame' }).click()
  await expect(page.locator('.bl-summary').first()).toHaveText('Inventory grid')
  await expect(page.locator('.blame-table .code').first()).toHaveText('inv')
})

test('Esc closes the diff view even when focus is elsewhere', async ({ app }) => {
  const { page } = app
  await page.locator('.g-row', { hasText: 'Inventory grid' }).click()
  await page.locator('.file-row', { hasText: 'b.txt' }).click()
  await expect(page.locator('.diff')).toBeVisible()
  await page.locator('.cp-subject').click() // focus outside the diff
  await page.keyboard.press('Escape')
  await expect(page.locator('.diff')).toHaveCount(0)
  await expect(page.locator('.graph')).toBeVisible()
})

test('search by file path and by code change', async ({ app }) => {
  const { page } = app
  await page.getByLabel('Search in').selectOption('path')
  await page.getByPlaceholder('File or folder name').fill('c.txt')
  await expect(page.locator('.g-row:not(.dim)')).toHaveCount(1)
  await expect(page.locator('.g-row:not(.dim)')).toContainText('Fix camera')
  await page.getByLabel('Search in').selectOption('code')
  await page.getByPlaceholder('Text added or removed').fill('inv')
  await expect(page.locator('.g-row:not(.dim)')).toHaveCount(1)
  await expect(page.locator('.g-row:not(.dim)')).toContainText('Inventory grid')
})
