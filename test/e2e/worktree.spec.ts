import { existsSync } from 'node:fs'
import { expect, test } from './fixtures'

test('worktrees: add one with Claude Code, see it in the sidebar and on the branch, remove it', async ({ app, repo }) => {
  const { page } = app
  const wtPath = `${repo.dir}-agent-task-1`
  repo.sh('branch', 'agent/task-1')
  await expect(page.locator('.sb-item', { hasText: 'task-1' })).toBeVisible()
  await page.locator('.sb-item', { hasText: 'task-1' }).click({ button: 'right' })
  await page.locator('.menu-item', { hasText: 'Create worktree from agent/task-1' }).click()
  await expect(page.getByLabel('Folder')).toHaveValue(wtPath)
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  // opened in a new tab with the Claude Code terminal up
  await expect(page.locator('.tab')).toHaveCount(2)
  await expect(page.locator('.tab.active')).toContainText('agent-task-1')
  await expect(page.locator('.tab-page:visible .term-panel')).toBeVisible()
  expect(existsSync(wtPath)).toBe(true)
  // back in the main repo: WORKTREES section and a worktree mark on the branch label
  await page.locator('.tab').first().click()
  const item = page.locator('.tab-page:visible .wt-item', { hasText: 'agent/task-1' })
  await expect(item).toBeVisible()
  // (same commit as main: the label sits behind "+1" and shows on hover)
  await page.locator('.tab-page:visible .g-row').first().locator('.g-refs').hover()
  await expect(page.locator('.tab-page:visible .g-row').first().locator('.refs-pop .pill-wt')).toHaveCount(1)
  // checking the branch out here explains where it is
  await page.locator('.tab-page:visible .sb-item:not(.wt-item)', { hasText: 'task-1' }).dblclick()
  await expect(page.locator('.toast.error')).toContainText('checked out in another worktree')
  // remove it
  await item.click({ button: 'right' })
  await page.locator('.menu-item', { hasText: 'Remove worktree' }).click()
  await page.getByRole('button', { name: 'Yes', exact: true }).click()
  await expect.poll(() => existsSync(wtPath)).toBe(false)
})
