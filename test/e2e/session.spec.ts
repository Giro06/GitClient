import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { _electron, test as base } from '@playwright/test'
import { resolve } from 'node:path'
import { expect, launch } from './fixtures'
import { tempRepo } from '../helpers'

const test = base

test('reopens the previous tabs, active tab and panels; remembers changes for next launch', async () => {
  const a = tempRepo()
  const b = tempRepo()
  for (const r of [a, b]) {
    r.write('x.txt', 'x\n')
    r.commit('init')
  }
  let ud = ''
  // first launch: restore a saved session (no repo passed on the command line)
  const app = await launch('', {}, (dir) => {
    ud = dir
    writeFileSync(
      join(dir, 'prefs.json'),
      JSON.stringify({ tabs: { repos: [a.dir, b.dir], active: 1 }, [`repo:${b.dir}`]: { termOpen: true, termHeight: 250 }, refsW: 240 })
    )
  })
  try {
    const { page } = app
    await expect(page.locator('.tab')).toHaveCount(2)
    await expect(page.locator('.tab.active')).toContainText(b.dir.split('/').pop()!)
    await expect(page.locator('.tab-page:visible .term-panel')).toBeVisible()
    await expect(page.locator('.tab-page:visible .g-refs').first()).toHaveCSS('width', '240px')
    // change things: close the terminal, switch to the first tab
    await page.locator('.tab-page:visible .term-tabs .icon-btn').last().click()
    await page.locator('.tab').first().click()
    await page.waitForTimeout(500) // prefs writes are debounced
  } finally {
    await app.electron.close()
  }
  // second launch on the same profile dir
  const app2 = await _electron.launch({
    args: [resolve(__dirname, '../..'), '--lang=en-US'],
    env: { ...process.env, GITCLIENT_TEST: '1', GITCLIENT_USER_DATA: ud } as Record<string, string>
  })
  try {
    const page = await app2.firstWindow()
    await expect(page.locator('.tab')).toHaveCount(2)
    await expect(page.locator('.tab.active')).toContainText(a.dir.split('/').pop()!)
    await page.locator('.tab').nth(1).click()
    await expect(page.locator('.tab-page:visible .term-panel')).toBeHidden()
  } finally {
    await app2.close()
    a.cleanup()
    b.cleanup()
  }
})
