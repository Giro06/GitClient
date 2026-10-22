import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './fixtures'

test.use({
  seed: {
    run(r) {
      r.sh('config', 'merge.conflictStyle', 'diff3')
      r.write('p.cs', 'class P {\n  speed = 5;\n  jump = 2;\n  Update();\n}\n')
      r.commit('Base')
      r.sh('switch', '-q', '-c', 'dash')
      r.write('p.cs', 'class P {\n  speed = 7;\n  jump = 2;\n  Update();\n  Dash();\n}\n')
      r.commit('Add dash')
      r.sh('switch', '-q', 'main')
      r.write('p.cs', 'class P {\n  speed = 6;\n  jump = 2;\n  Update();\n  Animate();\n}\n')
      r.commit('Tune')
      try {
        r.sh('merge', 'dash')
      } catch {
        /* conflict expected */
      }
    }
  }
})

test('resolves conflicts with A/B picks and finishes the merge', async ({ app, repo }) => {
  const { page } = app
  await expect(page.locator('.op-banner')).toContainText('Merge')
  await page.locator('.file-row', { hasText: 'p.cs' }).click()
  await expect(page.locator('.mt-progress')).toHaveText('0/2 resolved')
  // conflict 1: take theirs (speed = 7); conflict 2: both, ours first
  await page.locator('.mt-block.out').nth(0).getByRole('button', { name: 'B', exact: true }).click()
  await page.locator('.mt-block.out').nth(1).getByRole('button', { name: 'A+B', exact: true }).click()
  await expect(page.locator('.mt-progress')).toHaveText('2/2 resolved')
  await page.getByRole('button', { name: 'Save & mark resolved', exact: true }).click()
  await expect.poll(() => readFileSync(join(repo.dir, 'p.cs'), 'utf8')).toBe('class P {\n  speed = 7;\n  jump = 2;\n  Update();\n  Animate();\n  Dash();\n}\n')
  await expect(page.locator('.op-banner button', { hasText: 'Continue' })).toBeEnabled()
  await page.locator('.op-banner button', { hasText: 'Continue' }).click()
  await expect.poll(() => repo.sh('log', '-1', '--format=%P').trim().split(' ').length).toBe(2)
  await expect(page.locator('.op-banner')).toHaveCount(0)
})

test('per-line picks and hand edits', async ({ app, repo }) => {
  const { page } = app
  await page.locator('.file-row', { hasText: 'p.cs' }).click()
  // pick a single line from the B side in conflict 2
  await page.locator('.mt-pane.theirs .mt-line.pick', { hasText: 'Dash();' }).click()
  await page.locator('.mt-block.out').nth(0).getByRole('button', { name: 'Edit', exact: true }).click()
  await page.locator('.mt-block-edit').fill('  speed = 9;')
  await page.locator('.mt-out .mt-pane-head').click() // blur commits the edit
  await expect(page.locator('.mt-tag')).toHaveText('custom')
  await page.getByRole('button', { name: 'Save & mark resolved', exact: true }).click()
  await expect.poll(() => readFileSync(join(repo.dir, 'p.cs'), 'utf8')).toBe('class P {\n  speed = 9;\n  jump = 2;\n  Update();\n  Dash();\n}\n')
  await expect.poll(() => repo.sh('diff', '--name-only', '--diff-filter=U').trim()).toBe('')
})

test('saving with unresolved conflicts keeps markers after confirmation', async ({ app, repo }) => {
  const { page } = app
  await page.locator('.file-row', { hasText: 'p.cs' }).click()
  await page.locator('.mt-block.out').nth(0).getByRole('button', { name: 'A', exact: true }).click()
  await page.getByRole('button', { name: 'Save & mark resolved', exact: true }).click()
  await page.getByRole('button', { name: 'Yes', exact: true }).click()
  const content = readFileSync(join(repo.dir, 'p.cs'), 'utf8')
  expect(content).toContain('speed = 6;')
  expect(content).toContain('<<<<<<<')
  expect(repo.sh('diff', '--name-only', '--diff-filter=U').trim()).toBe('p.cs')
})

test('Claude resolves a single block', async ({ app }) => {
  const { page } = app
  await page.locator('.file-row', { hasText: 'p.cs' }).click()
  await page.locator('.mt-block.out').nth(0).getByRole('button', { name: 'Claude', exact: true }).click()
  // the fake claude answers every -p call with the same text
  await expect(page.locator('.mt-block.out').nth(0)).toContainText('Add fake feature')
  await expect(page.locator('.mt-progress')).toHaveText('1/2 resolved')
})
