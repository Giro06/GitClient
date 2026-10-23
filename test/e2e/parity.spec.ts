// GitKraken parity: every action GitKraken offers in a context (docs/PARITY.md) must be offered here
// too AND do the same thing to a real repo. Menus are checked as label lists, actions by inspecting git.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { expect, test, MOD } from './fixtures'

const bareOf = new Map<string, string>()

/**
 * main:     A ── B ── C        (pushed, origin/main)
 * feature:  A ── F1 ── F2      (pushed, origin/feature)
 * behind:   A                  (local only, ancestor of main)
 * tag v1 (annotated) on A, one stash, main checked out.
 */
test.use({
  seed: {
    run(r) {
      const bare = mkdtempSync(join(tmpdir(), 'gitclient-parity-remote-'))
      execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare])
      bareOf.set(r.dir, bare)
      r.write('readme.md', '# demo\n')
      r.write('shared.txt', 'base\n')
      r.commit('A init')
      r.sh('tag', '-a', 'v1', '-m', 'version one')
      r.sh('branch', 'behind')
      r.sh('switch', '-q', '-c', 'feature')
      r.write('f.txt', 'f1\n')
      r.commit('F1 feature start')
      r.write('f.txt', 'f2\n')
      r.write('shared.txt', 'feature\n')
      r.commit('F2 feature more')
      r.sh('switch', '-q', 'main')
      r.write('b.txt', 'b\n')
      r.commit('B main work')
      r.write('c.txt', 'c\n')
      r.commit('C main more')
      r.sh('remote', 'add', 'origin', bare)
      r.sh('push', '-q', '-u', 'origin', 'main', 'feature')
      r.write('readme.md', '# stashed\n')
      r.sh('stash', 'push', '-q', '-m', 'saved work')
    }
  }
})

async function menuItems(page: Page, target: Locator): Promise<string[]> {
  await target.click({ button: 'right' })
  await page.locator('.menu').waitFor()
  const items = (await page.locator('.menu-item:not(.disabled) > span:first-child').allInnerTexts()).map((s) => s.trim())
  await page.keyboard.press('Escape')
  await expect(page.locator('.menu')).toHaveCount(0)
  return items
}

async function pick(page: Page, target: Locator, label: string | RegExp): Promise<void> {
  await target.click({ button: 'right' })
  await page.locator('.menu-item:not(.disabled)', { hasText: label }).first().click()
}

const sidebarItem = (page: Page, label: string): Locator => page.locator('.tab-page:visible .sb-item', { has: page.locator('.sb-label', { hasText: new RegExp(`^${label}$`) }) }).first()
const row = (page: Page, subject: string): Locator => page.locator('.tab-page:visible .g-row', { hasText: subject }).first()
const log = (r: { sh: (...a: string[]) => string }, ref = 'HEAD'): string[] => safe(() => r.sh('log', '--format=%s', ref)).trim().split('\n')
/** git output for polling: a command failing mid-operation means "not there yet", not a test error. */
/** true once no rebase is running (scripted rebases pass through intermediate states the log can match) */
const rebaseDone = (r: { dir: string }): boolean => !existsSync(join(r.dir, '.git', 'rebase-merge')) && !existsSync(join(r.dir, '.git', 'rebase-apply'))
const safe = (fn: () => string): string => {
  try {
    return fn()
  } catch {
    return ''
  }
}

test.describe('menus offer what GitKraken offers', () => {
  test('local branch that is not checked out', async ({ app }) => {
    const items = await menuItems(app.page, sidebarItem(app.page, 'feature'))
    expect(items).toEqual(
      expect.arrayContaining([
        'Checkout feature',
        'Merge feature into main',
        'Merge main into feature',
        'Rebase main onto feature',
        'Interactive Rebase main onto feature',
        'Create branch here',
        'Push feature',
        'Set Upstream',
        'Rename feature',
        'Delete feature',
        'Delete feature and origin/feature',
        'Copy branch name',
        'Hide in the graph',
        'Solo'
      ])
    )
  })

  test('checked-out branch', async ({ app }) => {
    const items = await menuItems(app.page, sidebarItem(app.page, 'main'))
    expect(items).toEqual(expect.arrayContaining(['Pull', 'Push main', 'Set Upstream', 'Rename main', 'Copy branch name', 'Solo']))
    expect(items).not.toContain('Checkout main')
    expect(items).not.toContain('Delete main')
  })

  test('branch behind the checked-out one offers fast-forward', async ({ app }) => {
    const items = await menuItems(app.page, sidebarItem(app.page, 'behind'))
    expect(items).toContain('Fast-forward behind to main')
  })

  test('remote branch', async ({ app }) => {
    await app.page.locator('.sb-folder', { hasText: 'origin' }).first().waitFor()
    const items = await menuItems(app.page, app.page.locator('.tab-page:visible .sb-item', { hasText: 'feature' }).last())
    expect(items).toEqual(
      expect.arrayContaining(['Checkout origin/feature', 'Merge origin/feature into main', 'Rebase main onto origin/feature', 'Delete origin/feature', 'Copy branch name', 'Hide in the graph', 'Solo'])
    )
  })

  test('commit that is not a branch tip', async ({ app }) => {
    const items = await menuItems(app.page, row(app.page, 'B main work'))
    expect(items).toEqual(
      expect.arrayContaining([
        'Checkout this commit',
        'Create branch here',
        'Create tag here',
        'Create annotated tag here',
        'Cherry pick commit',
        'Revert commit',
        'Reset main to this commit',
        'Rebase main onto this commit',
        'Edit commit message',
        'Squash commit',
        'Drop commit',
        'Interactive Rebase children of this commit',
        'Compare commit against working directory',
        'Copy commit sha'
      ])
    )
  })

  test('stash', async ({ app }) => {
    const items = await menuItems(app.page, app.page.locator('.tab-page:visible .sb-item', { hasText: 'saved work' }))
    expect(items).toEqual(expect.arrayContaining(['Apply Stash', 'Pop Stash', 'Delete Stash', 'Edit stash message']))
  })

  test('tag', async ({ app }) => {
    await app.page.locator('.sb-header', { hasText: 'TAGS' }).click()
    const items = await menuItems(app.page, sidebarItem(app.page, 'v1'))
    expect(items).toEqual(expect.arrayContaining(['Checkout the commit at v1', 'Push tag to remote', 'Delete v1 locally', 'Delete v1 from origin', 'Copy tag name']))
  })

  test('file in a commit', async ({ app }) => {
    await row(app.page, 'B main work').click()
    const items = await menuItems(app.page, app.page.locator('.file-row', { hasText: 'b.txt' }))
    expect(items).toEqual(expect.arrayContaining(['File history', 'Blame', 'Restore file from this commit', 'Copy file path', 'Open in file manager']))
  })

  test('remote', async ({ app }) => {
    const items = await menuItems(app.page, app.page.locator('.tab-page:visible .sb-folder', { hasText: 'origin' }).first())
    expect(items).toEqual(expect.arrayContaining(['Fetch origin', 'Edit origin', 'Remove origin']))
    await expect(app.page.locator('.tab-page:visible .sb-header', { hasText: 'REMOTE' }).locator('.sb-add')).toBeVisible()
  })
})

test.describe('branch actions', () => {
  test('pull fast-forwards the checked-out branch', async ({ app, repo }) => {
    const other = mkdtempSync(join(tmpdir(), 'gitclient-parity-other-'))
    execFileSync('git', ['clone', '-q', bareOf.get(repo.dir)!, other])
    execFileSync('git', ['-C', other, '-c', 'user.name=O', '-c', 'user.email=o@x', 'commit', '-q', '--allow-empty', '-m', 'D from someone else'])
    execFileSync('git', ['-C', other, 'push', '-q'])
    await app.page.locator('.tb-btn', { hasText: 'Fetch' }).click()
    await pick(app.page, sidebarItem(app.page, 'main'), /^Pull$/)
    await expect.poll(() => log(repo)[0]).toBe('D from someone else')
  })

  test('fast-forward a branch that is behind, without checking it out', async ({ app, repo }) => {
    await pick(app.page, sidebarItem(app.page, 'behind'), 'Fast-forward behind to main')
    await expect.poll(() => repo.sh('rev-parse', 'behind').trim()).toBe(repo.sh('rev-parse', 'main').trim())
    expect(repo.sh('branch', '--show-current').trim()).toBe('main')
  })

  test('set upstream and push a branch to a remote', async ({ app, repo }) => {
    await pick(app.page, sidebarItem(app.page, 'behind'), 'Set Upstream')
    await app.page.getByRole('button', { name: 'OK', exact: true }).click()
    await expect.poll(() => safe(() => repo.sh('rev-parse', '--abbrev-ref', 'behind@{upstream}')).trim()).toBe('origin/behind')
  })

  test('delete a branch together with its remote branch', async ({ app, repo }) => {
    await pick(app.page, sidebarItem(app.page, 'feature'), 'Delete feature and origin/feature')
    await app.page.getByRole('button', { name: 'Yes', exact: true }).click()
    await expect.poll(() => repo.sh('branch', '-a', '--format=%(refname:short)')).not.toContain('feature')
  })

  test('hide and solo branches in the graph', async ({ app }) => {
    const { page } = app
    await expect(row(page, 'F2 feature more')).toBeVisible()
    await pick(page, sidebarItem(page, 'feature'), 'Hide in the graph')
    await expect(row(page, 'F2 feature more')).toHaveCount(0)
    await pick(page, sidebarItem(page, 'feature'), 'Show in the graph')
    await expect(row(page, 'F2 feature more')).toBeVisible()
    await pick(page, sidebarItem(page, 'feature'), 'Solo')
    await expect(row(page, 'C main more')).toHaveCount(0)
    await expect(row(page, 'F2 feature more')).toBeVisible()
    await pick(page, sidebarItem(page, 'feature'), 'Stop soloing')
    await expect(row(page, 'C main more')).toBeVisible()
  })

  test('interactive rebase: squash and drop, then start', async ({ app, repo }) => {
    const { page } = app
    await pick(page, sidebarItem(page, 'feature'), 'Checkout feature')
    await expect(page.locator('.sb-item.current')).toContainText('feature')
    await pick(page, sidebarItem(page, 'main'), 'Interactive Rebase feature onto main')
    const panel = page.locator('.irb')
    await expect(panel.locator('.irb-row')).toHaveCount(2)
    await panel.locator('.irb-row', { hasText: 'F2 feature more' }).locator('select').selectOption('squash')
    await panel.getByRole('button', { name: 'Start Rebase', exact: true }).click()
    await expect.poll(() => log(repo).slice(0, 4)).toEqual(['F1 feature start', 'C main more', 'B main work', 'A init'])
    // the subjects match mid-rebase too (after the pick, before the squash), so wait for the final message
    await expect.poll(() => safe(() => repo.sh('log', '-1', '--format=%B'))).toContain('F2 feature more') // squash keeps both messages
    await expect.poll(() => safe(() => repo.sh('status', '--porcelain=v2', '--branch'))).not.toContain('(detached)')
  })
})

test.describe('commit actions', () => {
  test('annotated tag', async ({ app, repo }) => {
    await pick(app.page, row(app.page, 'B main work'), 'Create annotated tag here')
    await app.page.getByLabel('Tag name').fill('v2')
    await app.page.getByLabel('Message').fill('second release')
    await app.page.getByRole('button', { name: 'OK', exact: true }).click()
    await expect.poll(() => repo.sh('for-each-ref', '--format=%(objecttype)', 'refs/tags/v2').trim()).toBe('tag')
  })

  test('edit the message of an older commit (reword)', async ({ app, repo }) => {
    await pick(app.page, row(app.page, 'B main work'), 'Edit commit message')
    await app.page.getByLabel('Summary').fill('B reworded')
    await app.page.getByRole('button', { name: 'OK', exact: true }).click()
    await expect.poll(() => rebaseDone(repo) && log(repo).join('|')).toBe('C main more|B reworded|A init')
    expect(repo.sh('stash', 'list')).toContain('saved work') // untouched
  })

  test('squash a commit into its parent and drop another', async ({ app, repo }) => {
    await pick(app.page, row(app.page, 'C main more'), 'Squash commit')
    await expect.poll(() => rebaseDone(repo) && log(repo).join('|')).toBe('B main work|A init')
    expect(repo.sh('show', '--name-only', '--format=', 'HEAD').trim().split('\n').sort()).toEqual(['b.txt', 'c.txt'])
    await pick(app.page, row(app.page, 'B main work'), 'Drop commit')
    await app.page.getByRole('button', { name: 'Yes', exact: true }).click()
    await expect.poll(() => rebaseDone(repo) && log(repo).join('|')).toBe('A init')
  })

  test('rebase the current branch onto a commit', async ({ app, repo }) => {
    await pick(app.page, row(app.page, 'F2 feature more'), 'Rebase main onto this commit')
    await expect.poll(() => log(repo).slice(0, 3)).toEqual(['C main more', 'B main work', 'F2 feature more'])
  })

  test('compare a commit against the working directory', async ({ app, repo }) => {
    repo.write('b.txt', 'b changed\n')
    await expect(app.page.locator('.g-row.wip')).toBeVisible()
    await pick(app.page, row(app.page, 'B main work'), 'Compare commit against working directory')
    await app.page.locator('.file-row', { hasText: 'b.txt' }).click()
    await expect(app.page.locator('.dl.add .code')).toHaveText('b changed')
  })

  test('multi-select: diff of two commits and cherry-pick both', async ({ app, repo }) => {
    const { page } = app
    await row(page, 'F1 feature start').click()
    await row(page, 'F2 feature more').click({ modifiers: [MOD] })
    await expect(page.locator('.right')).toContainText('2 commits selected')
    await pick(page, row(page, 'F2 feature more'), 'Cherry pick 2 commits')
    await expect.poll(() => log(repo).slice(0, 2)).toEqual(['F2 feature more', 'F1 feature start'])
  })
})

test.describe('stash, tag, file, remote actions', () => {
  test('edit a stash message', async ({ app, repo }) => {
    await pick(app.page, app.page.locator('.tab-page:visible .sb-item', { hasText: 'saved work' }), 'Edit stash message')
    await app.page.getByLabel('Message').fill('renamed stash')
    await app.page.getByRole('button', { name: 'OK', exact: true }).click()
    await expect.poll(() => safe(() => repo.sh('stash', 'list'))).toContain('renamed stash')
    expect(repo.sh('stash', 'list').trim().split('\n')).toHaveLength(1)
  })

  test('push a tag and delete it from the remote', async ({ app, repo }) => {
    await app.page.locator('.sb-header', { hasText: 'TAGS' }).click()
    await pick(app.page, sidebarItem(app.page, 'v1'), 'Push tag to remote')
    await expect.poll(() => execFileSync('git', ['-C', bareOf.get(repo.dir)!, 'tag'], { encoding: 'utf8' }).trim()).toBe('v1')
    await pick(app.page, sidebarItem(app.page, 'v1'), 'Delete v1 from origin')
    await app.page.getByRole('button', { name: 'Yes', exact: true }).click()
    await expect.poll(() => execFileSync('git', ['-C', bareOf.get(repo.dir)!, 'tag'], { encoding: 'utf8' }).trim()).toBe('')
  })

  test('restore a file from a commit', async ({ app, repo }) => {
    repo.write('b.txt', 'broken\n')
    await expect(app.page.locator('.g-row.wip')).toBeVisible() // rows shift down when WIP appears; click after that
    await row(app.page, 'B main work').click()
    await pick(app.page, app.page.locator('.file-row', { hasText: 'b.txt' }), 'Restore file from this commit')
    await expect.poll(() => readFileSync(join(repo.dir, 'b.txt'), 'utf8')).toBe('b\n')
  })

  test('add, edit and remove a remote', async ({ app, repo }) => {
    const { page } = app
    await page.locator('.tab-page:visible .sb-header', { hasText: 'REMOTE' }).locator('.sb-add').click()
    await page.getByLabel('Name').fill('upstream')
    await page.getByLabel('URL').fill('https://example.com/a.git')
    await page.getByRole('button', { name: 'OK', exact: true }).click()
    await expect.poll(() => repo.sh('remote').trim().split('\n').sort()).toEqual(['origin', 'upstream'])
    await pick(page, page.locator('.tab-page:visible .sb-folder', { hasText: 'upstream' }), 'Edit upstream')
    await page.getByLabel('URL').fill('https://example.com/b.git')
    await page.getByRole('button', { name: 'OK', exact: true }).click()
    await expect.poll(() => repo.sh('remote', 'get-url', 'upstream').trim()).toBe('https://example.com/b.git')
    await pick(page, page.locator('.tab-page:visible .sb-folder', { hasText: 'upstream' }), 'Remove upstream')
    await page.getByRole('button', { name: 'Yes', exact: true }).click()
    await expect.poll(() => repo.sh('remote').trim()).toBe('origin')
  })
})

test.describe('work in progress', () => {
  test('checkout with conflicting local changes offers to stash first', async ({ app, repo }) => {
    repo.write('shared.txt', 'local edit\n')
    await expect(app.page.locator('.g-row.wip')).toBeVisible()
    await app.page.locator('.tab-page:visible .sb-item', { hasText: 'feature' }).first().dblclick()
    await app.page.getByRole('button', { name: 'Stash and continue', exact: true }).click()
    await expect.poll(() => repo.sh('branch', '--show-current').trim()).toBe('feature')
    expect(repo.sh('stash', 'list')).toContain('Auto stash before checking out "feature"')
  })
})

test.describe('diff view', () => {
  test('split view, ignore whitespace, next change, word highlight', async ({ app, repo }) => {
    const { page } = app
    repo.write('readme.md', '#   demo\nsecond line\n') // first line: whitespace-only change
    await page.locator('.g-row.wip').click()
    await page.locator('.file-row', { hasText: 'readme.md' }).click()
    await expect(page.locator('.dl.add .code')).toHaveCount(2)
    await expect(page.locator('.dl.add .code .w-add').first()).toBeVisible()
    await page.getByRole('button', { name: 'Split', exact: true }).click()
    await expect(page.locator('.split-table')).toBeVisible()
    await page.getByRole('button', { name: 'Inline', exact: true }).click()
    await page.getByLabel('Ignore whitespace').check()
    await expect(page.locator('.dl.add .code')).toHaveCount(1) // only "second line" remains
    await page.getByTitle('Next change').click()
  })
})

test.describe('tabs, panels, keyboard', () => {
  test('tab menu: close other tabs and reopen closed tab', async ({ app }) => {
    const { page } = app
    await page.locator('.tab-add').click()
    await page.locator('.tab-add').click()
    await expect(page.locator('.tab')).toHaveCount(3)
    await pick(page, page.locator('.tab').first(), 'Close other tabs')
    await expect(page.locator('.tab')).toHaveCount(1)
    await page.keyboard.press(`${MOD}+Shift+T`)
    await expect(page.locator('.tab')).toHaveCount(2)
  })

  test('shortcuts: panels, branch, stage all, commit, j/k, help', async ({ app, repo }) => {
    const { page } = app
    await page.locator('.graph').focus()
    await page.keyboard.press(`${MOD}+j`)
    await expect(page.locator('.tab-page:visible .sidebar')).toBeHidden()
    await page.keyboard.press(`${MOD}+j`)
    await page.keyboard.press(`${MOD}+k`)
    await expect(page.locator('.tab-page:visible .right')).toBeHidden()
    await page.keyboard.press(`${MOD}+k`)
    await page.keyboard.press(`${MOD}+b`)
    await expect(page.getByLabel('Branch name')).toBeVisible()
    await page.keyboard.press('Escape')
    await page.locator('.graph').focus()
    const rows = page.locator('.tab-page:visible .g-row')
    const at = await rows.evaluateAll((els) => els.findIndex((e) => e.classList.contains('selected')))
    const here = await rows.nth(at).locator('.g-msg').innerText()
    const next = await rows.nth(at + 1).locator('.g-msg').innerText()
    await page.keyboard.press('j')
    await expect(page.locator('.g-row.selected .g-msg')).toHaveText(next)
    await page.keyboard.press('k')
    await expect(page.locator('.g-row.selected .g-msg')).toHaveText(here)
    repo.write('new.txt', 'n\n')
    await expect(page.locator('.g-row.wip')).toBeVisible()
    await page.keyboard.press(`${MOD}+Shift+s`)
    await expect.poll(() => repo.sh('diff', '--cached', '--name-only').trim()).toBe('new.txt')
    await page.keyboard.press(`${MOD}+Shift+m`)
    await expect(page.locator('.tab-page:visible .commit-subject')).toBeFocused()
    await page.keyboard.type('Keyboard commit')
    await page.keyboard.press(`${MOD}+Enter`)
    await expect.poll(() => log(repo)[0]).toBe('Keyboard commit')
    await page.locator('.graph').focus()
    await page.keyboard.press(`${MOD}+/`)
    await expect(page.locator('.shortcuts')).toContainText('Fetch')
  })

  test('command palette runs actions', async ({ app }) => {
    const { page } = app
    await page.keyboard.press(`${MOD}+Shift+p`)
    await page.getByPlaceholder('Type a command').fill('stash')
    await expect(page.locator('.palette-item').first()).toContainText('Stash')
    await page.getByPlaceholder('Type a command').fill('checkout feature')
    await page.keyboard.press('Enter')
    await expect(page.locator('.sb-item.current')).toContainText('feature')
  })

  test('column settings hide the author column', async ({ app }) => {
    const { page } = app
    await page.locator('.g-head').click({ button: 'right' })
    await page.locator('.menu-item', { hasText: 'Author' }).click()
    await expect(page.locator('.g-row .g-author').first()).toHaveCount(0)
  })

  test('zoom in and reset', async ({ app }) => {
    await app.page.keyboard.press(`${MOD}+=`)
    await expect.poll(() => app.electron.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomLevel())).toBeGreaterThan(0)
    await app.page.keyboard.press(`${MOD}+0`)
    await expect.poll(() => app.electron.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomLevel())).toBe(0)
  })
})
