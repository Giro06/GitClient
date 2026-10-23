import { expect, test } from './fixtures'

test('terminal tab runs a real shell in the repo', async ({ app, repo }) => {
  const { page } = app
  await page.locator('.tb-btn', { hasText: 'Terminal' }).click()
  await page.locator('.term-tab', { hasText: 'Terminal' }).click()
  await page.locator('.xterm-host:visible .xterm-helper-textarea').waitFor({ state: 'attached' })
  // a login shell with a heavy profile can take a while under load: wait for its prompt before typing
  await expect(page.locator('.xterm-host:visible .xterm-rows')).not.toHaveText(/^\s*$/, { timeout: 20_000 })
  await page.locator('.xterm-host:visible .xterm-helper-textarea').focus()
  // zsh/bash vs PowerShell
  await page.keyboard.type(process.platform === 'win32' ? 'echo "e2e-$(40+2)"; pwd\n' : 'echo e2e-$((40+2)) && pwd\n')
  await expect(page.locator('.xterm-host:visible .xterm-rows')).toContainText('e2e-42', { timeout: 20_000 })
  await expect(page.locator('.xterm-host:visible .xterm-rows')).toContainText(repo.dir.split(/[\\/]/).pop()!)
})

test('Claude bridge types commit questions into the claude terminal', async ({ app }) => {
  const { page } = app
  await app.rows().first().click({ button: 'right' })
  await page.locator('.menu-item', { hasText: 'Claude: explain this commit' }).click()
  const term = page.locator('.xterm-host:visible .xterm-rows')
  await expect(term).toContainText('FAKE CLAUDE READY', { timeout: 20_000 })
  await expect(term).toContainText('Explain what commit', { timeout: 20_000 })
})

test('quitting with live terminals exits cleanly (no native abort)', async ({ app }) => {
  const { page } = app
  await page.locator('.tb-btn', { hasText: 'Terminal' }).click() // spawns the claude pty
  await page.locator('.term-tab', { hasText: 'Terminal' }).click() // and a shell
  await expect(page.locator('.term-tab .dot.on')).toHaveCount(2)
  const exited = new Promise<{ code: number | null; signal: string | null }>((res) =>
    app.electron.process().once('exit', (code, signal) => res({ code, signal }))
  )
  await app.electron.evaluate(({ app: a }) => a.quit())
  // before the fix node-pty's exit callback threw during teardown -> SIGABRT
  expect(await exited).toEqual({ code: 0, signal: null })
})

test('tabs: new tab shows the welcome page, closing returns to the repo', async ({ app }) => {
  const { page } = app
  await page.locator('.tab-add').click()
  await expect(page.locator('.tab')).toHaveCount(2)
  await expect(page.getByRole('button', { name: 'Open repo', exact: true })).toBeVisible()
  await page.locator('.tab.active .tab-x').click()
  await expect(page.locator('.tab')).toHaveCount(1)
  await expect(app.rows().first()).toBeVisible()
})

test('closing the window while repos change does not crash the main process', async ({ app, repo }) => {
  test.skip(process.platform !== 'darwin', 'only macOS keeps the app alive without windows')
  await app.electron.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  // fs events after the window is gone used to throw "Object has been destroyed"
  for (let i = 0; i < 3; i++) {
    repo.write(`late-${i}.txt`, 'x\n')
    await new Promise((r) => setTimeout(r, 300))
  }
  await new Promise((r) => setTimeout(r, 800))
  expect(app.mainLog.join('')).not.toContain('UNCAUGHT_MAIN')
  // re-open like the dock icon would
  await app.electron.evaluate(({ app: a }) => a.emit('activate'))
  await expect.poll(async () => (await app.electron.windows()).length).toBe(1)
})

test('activity tab lists what the app ran, with failures expandable', async ({ app, repo }) => {
  const { page } = app
  await page.locator('.tb-btn', { hasText: 'Branch' }).click()
  await page.getByLabel('Branch name').fill('feature/log')
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await expect.poll(() => repo.sh('branch', '--show-current').trim()).toBe('feature/log')
  await page.locator('.tb-btn', { hasText: 'Terminal' }).click()
  await page.locator('.term-tab', { hasText: 'Activity' }).click()
  await expect(page.locator('.act-row').first()).toContainText('git switch -c feature/log')
  // a failing command shows its error on click
  repo.sh('remote', 'add', 'origin', 'https://127.0.0.1:9/nothing.git')
  await page.locator('.tb-btn', { hasText: 'Fetch' }).click()
  const fail = page.locator('.act-row.fail').first()
  await expect(fail).toContainText('git fetch --all')
  await fail.click()
  await expect(fail.locator('.act-err')).toContainText('127.0.0.1')
})
