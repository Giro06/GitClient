import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test as base } from '@playwright/test'
import { expect, launch } from './fixtures'
import { tempRepo } from '../helpers'

const test = base

test('background fetch announces new upstream commits and pulls them from the banner', async () => {
  const bare = mkdtempSync(join(tmpdir(), 'gitclient-af-remote-'))
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare])
  const r = tempRepo()
  r.write('a.txt', 'a\n')
  r.commit('Initial commit')
  r.sh('remote', 'add', 'origin', bare)
  r.sh('push', '-q', '-u', 'origin', 'main')
  const app = await launch(r.dir, {}, (ud) => writeFileSync(join(ud, 'prefs.json'), JSON.stringify({ autoFetchMs: 800 })))
  try {
    const { page } = app
    await expect(page.locator('.incoming')).toHaveCount(0)
    const other = mkdtempSync(join(tmpdir(), 'gitclient-af-other-'))
    execFileSync('git', ['clone', '-q', bare, other])
    for (const who of ['Ozan', 'Toygar'])
      execFileSync('git', ['-C', other, '-c', `user.name=${who}`, '-c', 'user.email=x@x', 'commit', '-q', '--allow-empty', '-m', `From ${who}`])
    execFileSync('git', ['-C', other, 'push', '-q'])
    // no click: the background fetch finds them
    const banner = page.locator('.incoming')
    await expect(banner).toContainText('2 new commits on origin/main', { timeout: 15_000 })
    await expect(banner).toContainText('Ozan')
    await banner.getByRole('button', { name: 'Pull ↓2', exact: true }).click()
    await expect(banner).toHaveCount(0)
    await expect.poll(() => r.sh('log', '-1', '--format=%s').trim()).toBe('From Toygar')
    expect(app.mainLog.join('')).not.toContain('UNCAUGHT_MAIN')
  } finally {
    await app.close()
    r.cleanup()
  }
})

test('repeated Fetch clicks share one download and the new commits still show up', async () => {
  const bare = mkdtempSync(join(tmpdir(), 'gitclient-af-remote-'))
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare])
  const r = tempRepo()
  r.write('a.txt', 'a\n')
  r.commit('Initial commit')
  r.sh('remote', 'add', 'origin', bare)
  r.sh('push', '-q', '-u', 'origin', 'main')
  const app = await launch(r.dir, {}, (ud) => writeFileSync(join(ud, 'prefs.json'), JSON.stringify({ autoFetchMinutes: 0 })))
  try {
    const { page } = app
    const other = mkdtempSync(join(tmpdir(), 'gitclient-af-other-'))
    execFileSync('git', ['clone', '-q', bare, other])
    execFileSync('git', ['-C', other, '-c', 'user.name=Toygar', '-c', 'user.email=x@x', 'commit', '-q', '--allow-empty', '-m', 'Tall stacks'])
    execFileSync('git', ['-C', other, 'push', '-q'])
    // five fetches at once (clicks, ⌘L, auto-fetch): git runs one
    const results = await page.evaluate(async (repo) => {
      const api = (window as unknown as { api: { git(r: string, a: string[]): Promise<{ ok: boolean }> } }).api
      return Promise.all([1, 2, 3, 4, 5].map(() => api.git(repo, ['fetch', '--all', '--prune', '--tags'])))
    }, r.dir)
    expect(results.every((x) => x.ok)).toBe(true)
    const fetches = await page.evaluate(async () => {
      const api = (window as unknown as { api: { activity(): Promise<{ args: string[] }[]> } }).api
      return (await api.activity()).filter((e) => e.args.includes('fetch')).length
    })
    expect(fetches).toBe(1)
    // the toolbar button still works and the graph shows the pushed commit
    await page.locator('.tb-btn', { hasText: 'Fetch' }).click()
    await expect(page.locator('.toast.success')).toContainText('Fetch')
    await expect(page.locator('.g-row', { hasText: 'Tall stacks' })).toBeVisible()
    expect(app.mainLog.join('')).not.toContain('UNCAUGHT_MAIN')
  } finally {
    await app.close()
    r.cleanup()
  }
})
