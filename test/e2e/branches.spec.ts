import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from './fixtures'

test('creates a branch from the toolbar and checks it out', async ({ app, repo }) => {
  const { page } = app
  await page.locator('.tb-btn', { hasText: 'Branch' }).click()
  await page.getByLabel('Branch name').fill('feature/e2e')
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(page.locator('.sb-item.current')).toContainText('e2e')
  expect(repo.sh('branch', '--show-current').trim()).toBe('feature/e2e')
})

test('merges a branch through the sidebar context menu', async ({ app, repo }) => {
  const { page } = app
  repo.sh('switch', '-q', '-c', 'topic')
  repo.write('t.txt', 't\n')
  repo.commit('Topic work')
  repo.sh('switch', '-q', 'main')
  repo.write('m.txt', 'm\n')
  repo.commit('Main work')
  await expect(page.locator('.sb-item', { hasText: 'topic' })).toBeVisible()
  await page.locator('.sb-item', { hasText: 'topic' }).click({ button: 'right' })
  await page.locator('.menu-item', { hasText: 'Merge topic into main' }).click()
  await expect.poll(() => repo.sh('log', '-1', '--format=%P').trim().split(' ').length).toBe(2)
  await expect(app.rows().first().locator('.g-msg')).toContainText("Merge branch 'topic'")
})

test('push without upstream sets it, then a rejected push offers pull', async ({ app, repo }) => {
  const { page } = app
  const remoteDir = mkdtempSync(join(tmpdir(), 'gitclient-e2e-remote-'))
  try {
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remoteDir])
    repo.sh('remote', 'add', 'origin', remoteDir)
    // never fetched: no remote refs exist yet, push must still find "origin"
    await page.locator('.tb-btn', { hasText: 'Push' }).click()
    await expect(page.locator('.toast.success')).toContainText('Push done')
    expect(repo.sh('rev-parse', '--abbrev-ref', 'main@{upstream}').trim()).toBe('origin/main')

    // someone else pushes; our local commit diverges
    const other = mkdtempSync(join(tmpdir(), 'gitclient-e2e-other-'))
    execFileSync('git', ['clone', '-q', remoteDir, other])
    execFileSync('git', ['-C', other, '-c', 'user.name=O', '-c', 'user.email=o@x', 'commit', '-q', '--allow-empty', '-m', 'Other'])
    execFileSync('git', ['-C', other, 'push', '-q'])
    rmSync(other, { recursive: true, force: true })
    repo.write('x.txt', 'x\n')
    repo.commit('Local')
    await page.locator('.tb-btn', { hasText: 'Push' }).click()
    await page.locator('.menu-item', { hasText: 'Pull (rebase), then push' }).click()
    await expect.poll(() => execFileSync('git', ['-C', remoteDir, 'log', '--format=%s', 'main'], { encoding: 'utf8' }).trim().split('\n')).toEqual(['Local', 'Other', 'Initial commit'])
  } finally {
    rmSync(remoteDir, { recursive: true, force: true })
  }
})

test('unreachable remote shows a readable error instead of raw git output', async ({ app, repo }) => {
  const { page } = app
  repo.sh('remote', 'add', 'origin', 'https://127.0.0.1:9/nothing.git')
  await page.locator('.tb-btn', { hasText: 'Fetch' }).click()
  await expect(page.locator('.toast.error')).toContainText('Network error')
  await expect(page.locator('.toast.error .toast-detail')).toContainText('127.0.0.1')
})

test('stash and pop from the toolbar', async ({ app, repo }) => {
  const { page } = app
  repo.write('readme.md', 'changed\n')
  await expect(page.locator('.g-row.wip')).toBeVisible()
  await page.locator('.tb-btn', { hasText: 'Stash' }).click()
  await page.getByLabel('Message (optional)').fill('my stash')
  await page.getByRole('button', { name: 'Stash', exact: true }).last().click()
  await expect(page.locator('.sb-item', { hasText: 'my stash' })).toBeVisible()
  await expect(page.locator('.g-row.wip')).toHaveCount(0)
  await page.locator('.tb-btn', { hasText: 'Pop' }).click()
  await expect(page.locator('.g-row.wip')).toBeVisible()
  expect(repo.sh('stash', 'list').trim()).toBe('')
})

test('merge the checked-out branch into main fast-forwards main without a checkout (and undo)', async ({ app, repo }) => {
  const { page } = app
  repo.sh('switch', '-q', '-c', 'port')
  repo.write('p.txt', 'p\n')
  repo.commit('Port work')
  await expect(page.locator('.sb-item.current')).toContainText('port')
  await page.locator('.sb-item.current').click({ button: 'right' })
  await page.locator('.menu-item', { hasText: 'Merge port into main' }).click()
  await expect(page.locator('.toast.success')).toContainText('main fast-forwarded to port')
  expect(repo.sh('rev-parse', 'main').trim()).toBe(repo.sh('rev-parse', 'port').trim())
  expect(repo.sh('branch', '--show-current').trim()).toBe('port') // still where we were
  await page.locator('.tb-btn', { hasText: 'Undo' }).click()
  await expect.poll(() => repo.sh('log', '-1', '--format=%s', 'main').trim()).toBe('Initial commit')
})

test('merging into a diverged branch checks it out and merges there', async ({ app, repo }) => {
  const { page } = app
  repo.sh('switch', '-q', '-c', 'port')
  repo.write('p.txt', 'p\n')
  repo.commit('Port work')
  repo.sh('switch', '-q', 'main')
  repo.write('m.txt', 'm\n')
  repo.commit('Main work')
  repo.sh('switch', '-q', 'port')
  await expect(page.locator('.sb-item.current')).toContainText('port')
  await page.locator('.sb-item', { hasText: 'main' }).click({ button: 'right' })
  await page.locator('.menu-item', { hasText: 'Merge port into main' }).click()
  await expect.poll(() => repo.sh('log', '-1', '--format=%P', 'main').trim().split(' ').length).toBe(2)
  expect(repo.sh('branch', '--show-current').trim()).toBe('main')
})

test('right-clicking a branch tip in the graph offers the branch actions, including merge into main', async ({ app, repo }) => {
  const { page } = app
  repo.sh('switch', '-q', '-c', 'port')
  repo.write('p.txt', 'p\n')
  repo.commit('Port work')
  await expect(app.rows().first()).toContainText('Port work')
  await app.rows().first().click({ button: 'right' })
  await expect(page.locator('.menu-item', { hasText: 'Checkout port' })).toHaveCount(0) // already checked out
  await page.locator('.menu-item', { hasText: 'Merge port into main' }).click()
  await expect.poll(() => repo.sh('rev-parse', 'main').trim()).toBe(repo.sh('rev-parse', 'port').trim())
})
