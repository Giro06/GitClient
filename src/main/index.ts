import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { execFileSync, spawn } from 'node:child_process'
import { accessSync, appendFileSync, chmodSync, constants, existsSync, FSWatcher, readdirSync, readFileSync, watch, writeFileSync } from 'node:fs'
import { basename, delimiter, join, relative, resolve, sep } from 'node:path'
import * as pty from 'node-pty'
import { DEFAULT_GITHUB_CLIENT_ID } from '../shared/config'
import type { AccessDiagnosis, DeviceLogin, DiffOptions, DiffSource, GraphFilter, GitResult, Profile, RebaseStep, Settings } from '../shared/types'
import { createPull, diagnoseRepoAccess, fetchOrgs, listPulls, fetchUser, listRepos, getToken, hasCredential, parseGitHubRemote, pollForToken, removeCredential, renewExpiring, restoreCredentials, startDeviceFlow, storeCredential } from './github'
import { activity, onActivity, recordActivity } from './activity'
import { createNetQueue, gitSubcommand, lastProgress, NETWORK, stripProgress } from './netQueue'
import { applyPatch, blame, blobDataUrl, lfsInfo, searchCommits, changedFiles, commitDetail, describeRepos, diff, fileHistory, findRepos, git, isRepo, rebaseInteractive, rebaseTodo, repoRoot, snapshot, stagedDiff } from './git'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'

// GUI apps on macOS start with a minimal PATH; borrow the login shell's so git/claude/brew tools resolve.
if (process.platform === 'darwin') {
  try {
    const sh = process.env.SHELL || '/bin/zsh'
    const p = execFileSync(sh, ['-ilc', 'printf %s "$PATH"'], { encoding: 'utf8', timeout: 5000 })
    if (p) process.env.PATH = p
  } catch {
    /* keep default PATH */
  }
}

let win: BrowserWindow | null = null

// Show as "GitClient" with our icon even in `npm run dev` (packaged builds get both from electron-builder).
app.setName('GitClient')
const ICON = join(__dirname, '../../build/icon.png')

// Test/dev hooks: isolated profile dir, a stand-in `claude` binary, and main-process errors on stderr
// (instead of a blocking dialog) so E2E tests can assert the app never crashed.
if (process.env.GITCLIENT_USER_DATA) app.setPath('userData', process.env.GITCLIENT_USER_DATA)
const CLAUDE_BIN = process.env.GITCLIENT_CLAUDE_BIN || 'claude'
if (process.env.GITCLIENT_TEST) {
  process.on('uncaughtException', (err) => console.error('UNCAUGHT_MAIN', err))
  process.on('unhandledRejection', (err) => console.error('UNCAUGHT_MAIN', err))
}

/** Send to the window only while it exists (macOS keeps the app alive after the window closes). */
function sendToWindow(channel: string, ...args: unknown[]): void {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, ...args)
}
let lang: 'en' | 'tr' = 'en'
const MSG = {
  en: { notRepo: (n: string) => `${n} is not a git repository.`, initQ: 'Initialize a new repository here?', cancel: 'Cancel', claudeFail: (m: string) => `Could not run claude: ${m}`, nothingStaged: 'Nothing staged.' },
  tr: { notRepo: (n: string) => `${n} bir git reposu değil.`, initQ: 'Burada yeni bir repo başlatılsın mı?', cancel: 'İptal', claudeFail: (m: string) => `claude çalıştırılamadı: ${m}`, nothingStaged: 'Stage edilmiş değişiklik yok.' }
}
const msg = () => MSG[lang]

// ---------- settings ----------
const settingsFile = (): string => join(app.getPath('userData'), 'settings.json')
function loadSettings(): Settings {
  let s: Partial<Settings> = {}
  try {
    s = JSON.parse(readFileSync(settingsFile(), 'utf8'))
  } catch {
    /* first run */
  }
  return { githubClientId: s.githubClientId || process.env.GITCLIENT_GITHUB_CLIENT_ID || DEFAULT_GITHUB_CLIENT_ID, scanRoots: s.scanRoots ?? [] }
}

// ---------- persisted UI prefs (tabs, panels, widths, language, window bounds) ----------
const prefsFile = (): string => join(app.getPath('userData'), 'prefs.json')
let prefsCache: Record<string, unknown> | null = null
let prefsTimer: NodeJS.Timeout | null = null
function prefs(): Record<string, unknown> {
  if (!prefsCache) {
    try {
      prefsCache = JSON.parse(readFileSync(prefsFile(), 'utf8'))
    } catch {
      prefsCache = {}
    }
  }
  return prefsCache!
}
function setPref(key: string, value: unknown): void {
  prefs()[key] = value
  if (prefsTimer) clearTimeout(prefsTimer)
  prefsTimer = setTimeout(flushPrefs, 300)
}
function flushPrefs(): void {
  if (prefsTimer) clearTimeout(prefsTimer)
  prefsTimer = null
  if (prefsCache) writeFileSync(prefsFile(), JSON.stringify(prefsCache, null, 2))
}

// ---------- git editor shim for scripted interactive rebases ----------
// git runs GIT_SEQUENCE_EDITOR / GIT_EDITOR with the file to edit as last argument. "copy <src>" replaces
// it with our prepared todo; "keep" accepts what git wrote (e.g. combined squash messages).
function editorScript(): string {
  const p = join(app.getPath('userData'), 'git-editor.js')
  writeFileSync(p, "const fs=require('fs');const a=process.argv.slice(2);if(a[0]==='copy')fs.copyFileSync(a[1],a[a.length-1]);\n")
  return p
}

// ---------- github device flow ----------
const pendingLogins = new Map<string, DeviceLogin>()
let loginCancelled = false

/** GitHub logins of the saved accounts. */
function accountLogins(): string[] {
  try {
    const profiles = JSON.parse(readFileSync(join(app.getPath('userData'), 'profiles.json'), 'utf8')) as Profile[]
    return [...new Set(profiles.map((p) => p.githubLogin ?? '').filter(Boolean))]
  } catch {
    return []
  }
}

// git drops a credential after a 401; put signed-in tokens back before anything needs them.
let restoring: Promise<void> | null = null
function ensureCredentials(): Promise<void> {
  const home = app.getPath('home')
  restoring ??= renewExpiring(home, accountLogins(), loadSettings().githubClientId)
    .then(({ renewed, failed }) => {
      const now = Date.now()
      for (const login of renewed) recordActivity(home, ['(sign-in renewed)', login], true, now, '')
      for (const login of failed) recordActivity(home, ['(sign-in renewal failed)', login], false, now, 'GitHub rejected the refresh token; sign in again')
    })
    .catch(() => {})
    .then(() => restoreCredentials(home, accountLogins()))
    .then(({ restored, revoked }) => {
      const now = Date.now()
      for (const login of restored) recordActivity(app.getPath('home'), ['(sign-in restored)', login], true, now, '')
      for (const login of revoked) recordActivity(app.getPath('home'), ['(sign-in expired)', login], false, now, 'GitHub no longer accepts this token; sign in again')
    })
    .catch(() => {})
    .finally(() => (restoring = null))
  return restoring
}

// ---------- recent repos ----------
const recentFile = (): string => join(app.getPath('userData'), 'recent.json')
function loadRecent(): string[] {
  try {
    return JSON.parse(readFileSync(recentFile(), 'utf8'))
  } catch {
    return []
  }
}
function saveRecent(list: string[]): void {
  writeFileSync(recentFile(), JSON.stringify(list.slice(0, 20)))
}
function touchRecent(path: string): void {
  saveRecent([path, ...loadRecent().filter((p) => p !== path)])
}

// ---------- repo watchers (one per open tab) ----------
const watchers = new Map<string, { w: FSWatcher; timer: NodeJS.Timeout | null; refs: number }>()
function watchRepo(repo: string): void {
  const existing = watchers.get(repo)
  if (existing) {
    existing.refs++
    return
  }
  const gitSeg = '.git' + sep
  try {
    const entry = { w: null as unknown as FSWatcher, timer: null as NodeJS.Timeout | null, refs: 1 }
    entry.w = watch(repo, { recursive: true }, (_ev, file) => {
      if (file) {
        const f = file.toString()
        // Inside .git only refs/HEAD/index/config (remotes, identity) matter; object writes and lock files are noise.
        if (f === '.git' || f.startsWith(gitSeg)) {
          const rest = f.slice(gitSeg.length)
          if (!(rest === 'HEAD' || rest === 'index' || rest === 'config' || rest.startsWith('refs') || rest.endsWith('_HEAD') || rest === 'packed-refs'))
            return
        } else if (f.includes('node_modules')) return
      }
      if (entry.timer) clearTimeout(entry.timer)
      entry.timer = setTimeout(() => sendToWindow('repo-changed', repo), 250)
    })
    watchers.set(repo, entry)
  } catch {
    /* unwatchable path: manual refresh still works */
  }
}
function unwatchRepo(repo: string): void {
  const e = watchers.get(repo)
  if (!e || --e.refs > 0) return
  e.w.close()
  watchers.delete(repo)
}

// ---------- terminals ----------
const terms = new Map<string, pty.IPty>()
// node-pty spawns via a prebuilt `spawn-helper`; when npm skips the package's install script it loses its
// exec bit and every spawn fails with "posix_spawnp failed". Restore it once at startup.
function ensureSpawnHelper(): void {
  if (process.platform === 'win32') return
  const root = join(require.resolve('node-pty/package.json'), '..').replace('app.asar', 'app.asar.unpacked')
  for (const dir of [join(root, 'build', 'Release'), ...(existsSync(join(root, 'prebuilds')) ? readdirSync(join(root, 'prebuilds')).map((d) => join(root, 'prebuilds', d)) : [])]) {
    const helper = join(dir, 'spawn-helper')
    if (!existsSync(helper)) continue
    try {
      accessSync(helper, constants.X_OK)
    } catch {
      try {
        chmodSync(helper, 0o755)
      } catch {
        /* read-only install: spawn will report the error */
      }
    }
  }
}

function defaultShell(): { file: string; args: string[] } {
  if (process.platform === 'win32') return { file: 'powershell.exe', args: ['-NoLogo'] }
  return { file: process.env.SHELL || '/bin/zsh', args: ['-l'] }
}

// ---------- claude headless ----------
/**
 * Headless `claude -p`, with the instructions and the material both on stdin. No prompt text on the
 * command line: on Windows `claude` is a .cmd shim run through cmd.exe, where quotes, newlines and
 * backticks in an argument would be mangled (or interpreted).
 */
export function claudeStdin(prompt: string, input: string): string {
  return `${prompt}\n\n---\n\n${input}`
}

function runClaude(cwd: string, prompt: string, input: string): Promise<GitResult> {
  return new Promise((resolve) => {
    const child = spawn(CLAUDE_BIN, ['-p'], { cwd, shell: process.platform === 'win32', windowsHide: true })
    let out = ''
    let err = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (err += d))
    child.on('error', (e) => resolve({ ok: false, out: '', err: msg().claudeFail(e.message) }))
    child.on('close', (code) => resolve({ ok: code === 0, out: out.trim(), err }))
    child.stdin.end(claudeStdin(prompt, input))
  })
}

/** Resolve a repo-relative path, refusing anything that escapes the repo. */
function insideRepo(repo: string, p: string): string {
  const full = resolve(repo, p)
  const rel = relative(repo, full)
  if (!rel || rel.startsWith('..') || resolve(rel) === rel) throw new Error(`path outside repo: ${p}`)
  return full
}

function registerIpc(): void {
  ipcMain.on('prefs-all', (e) => (e.returnValue = prefs()))
  ipcMain.handle('activity', () => activity())
  onActivity((e) => sendToWindow('activity', e))
  ipcMain.on('prefs-set', (_e, key: string, value: unknown) => setPref(key, value))
  ipcMain.handle('open-repo-dialog', async () => {
    const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory'] })
    if (r.canceled || !r.filePaths[0]) return null
    const p = r.filePaths[0]
    if (!(await isRepo(p))) {
      const choice = await dialog.showMessageBox(win!, {
        type: 'question',
        message: msg().notRepo(basename(p)),
        detail: msg().initQ,
        buttons: ['git init', msg().cancel],
        defaultId: 0,
        cancelId: 1
      })
      if (choice.response !== 0) return null
      await git(p, ['init'])
    }
    const root = await repoRoot(p)
    touchRecent(root)
    return root
  })
  ipcMain.handle('pick-directory', async () => {
    const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory', 'createDirectory'] })
    return r.canceled ? null : r.filePaths[0] ?? null
  })
  ipcMain.handle('pick-file', async () => {
    const r = await dialog.showOpenDialog(win!, { properties: ['openFile', 'showHiddenFiles'], defaultPath: join(app.getPath('home'), '.ssh') })
    return r.canceled ? null : r.filePaths[0] ?? null
  })
  ipcMain.handle('load-profiles', () => {
    try {
      return JSON.parse(readFileSync(join(app.getPath('userData'), 'profiles.json'), 'utf8'))
    } catch {
      return []
    }
  })
  ipcMain.handle('save-profiles', (_e, p: unknown) => writeFileSync(join(app.getPath('userData'), 'profiles.json'), JSON.stringify(p, null, 2)))
  ipcMain.handle('get-settings', () => loadSettings())
  ipcMain.handle('set-settings', (_e, patch: Partial<Settings>) => {
    const next = { ...loadSettings(), ...patch }
    writeFileSync(settingsFile(), JSON.stringify(next, null, 2))
    return next
  })
  ipcMain.handle('github-start', async () => {
    const { githubClientId } = loadSettings()
    if (!githubClientId) return { ok: false, error: 'no-client-id' }
    try {
      const login = await startDeviceFlow(githubClientId)
      pendingLogins.set(login.deviceCode, login)
      loginCancelled = false
      shell.openExternal(login.verificationUri)
      return { ok: true, login }
    } catch (err) {
      return { ok: false, error: String((err as Error).message ?? err) }
    }
  })
  ipcMain.handle('github-wait', async (_e, deviceCode: string) => {
    const dc = pendingLogins.get(deviceCode)
    if (!dc) return { ok: false, error: 'unknown device code' }
    try {
      const grant = await pollForToken(loadSettings().githubClientId, dc, () => loginCancelled)
      const account = await fetchUser(grant.token)
      await storeCredential(app.getPath('home'), account.login, grant)
      return { ok: true, account }
    } catch (err) {
      return { ok: false, error: String((err as Error).message ?? err) }
    } finally {
      pendingLogins.delete(deviceCode)
    }
  })
  ipcMain.on('github-cancel', () => (loginCancelled = true))
  ipcMain.handle('github-repos', async (_e, login: string) => {
    await ensureCredentials()
    const token = await getToken(app.getPath('home'), login)
    if (!token) return { ok: false, error: 'not-signed-in' }
    try {
      const [repos, orgs] = await Promise.all([listRepos(token), fetchOrgs(token)])
      return { ok: true, repos, orgs }
    } catch (err) {
      return { ok: false, error: String((err as Error).message ?? err) }
    }
  })
  /** owner/repo of the repo's GitHub remote and a token of a signed-in account that can read it. */
  const githubAccess = async (repo: string): Promise<{ owner: string; name: string; token: string } | { error: string }> => {
    const remotes = (await git(repo, ['remote'])).out.split('\n').filter(Boolean)
    const remote = remotes.includes('origin') ? 'origin' : remotes[0]
    const gh = remote ? parseGitHubRemote((await git(repo, ['remote', 'get-url', remote])).out) : null
    if (!gh) return { error: 'not-github' }
    let profiles: Profile[] = []
    try {
      profiles = JSON.parse(readFileSync(join(app.getPath('userData'), 'profiles.json'), 'utf8'))
    } catch {
      /* none */
    }
    const local = (await git(repo, ['config', '--local', 'credential.username'])).out.trim()
    const logins = [...new Set([local, ...profiles.map((p) => p.githubLogin ?? '')].filter(Boolean))]
    await ensureCredentials()
    for (const login of logins) {
      const token = await getToken(app.getPath('home'), login)
      if (token && (await diagnoseRepoAccess(token, gh.owner, gh.repo)).kind === 'ok') return { owner: gh.owner, name: gh.repo, token }
    }
    return { error: 'no-access' }
  }
  ipcMain.handle('github-pulls', async (_e, repo: string) => {
    const acc = await githubAccess(repo)
    if ('error' in acc) return { ok: false, error: acc.error }
    try {
      return { ok: true, prs: await listPulls(acc.token, acc.owner, acc.name), owner: acc.owner, name: acc.name }
    } catch (err) {
      return { ok: false, error: String((err as Error).message ?? err) }
    }
  })
  ipcMain.handle('github-create-pull', async (_e, repo: string, pr: { title: string; body: string; head: string; base: string; draft: boolean }) => {
    const acc = await githubAccess(repo)
    if ('error' in acc) return { ok: false, error: acc.error }
    try {
      return { ok: true, ...(await createPull(acc.token, acc.owner, acc.name, pr)) }
    } catch (err) {
      return { ok: false, error: String((err as Error).message ?? err) }
    }
  })
  ipcMain.handle('github-diagnose', async (_e, repo: string): Promise<AccessDiagnosis> => {
    const remotes = (await git(repo, ['remote'])).out.split('\n').filter(Boolean)
    const remote = remotes.includes('origin') ? 'origin' : remotes[0]
    const gh = remote ? parseGitHubRemote((await git(repo, ['remote', 'get-url', remote])).out) : null
    if (!gh) return { kind: 'unknown' }
    let profiles: Profile[] = []
    try {
      profiles = JSON.parse(readFileSync(join(app.getPath('userData'), 'profiles.json'), 'utf8'))
    } catch {
      /* no accounts yet */
    }
    const local = (await git(repo, ['config', '--local', 'credential.username'])).out.trim()
    const logins = [...new Set([local, ...profiles.map((p) => p.githubLogin ?? '')].filter(Boolean))]
    const home = app.getPath('home')
    await ensureCredentials()
    let restricted: AccessDiagnosis | null = null
    for (const login of logins) {
      const token = await getToken(home, login)
      if (!token) continue
      const a = await diagnoseRepoAccess(token, gh.owner, gh.repo)
      if (a.kind === 'ok') return login === local ? { kind: 'unknown' } : { kind: 'wrong-account', login }
      if (a.kind === 'sso-required') return { kind: 'sso-required', login, url: a.url }
      if (a.kind === 'oauth-restricted' && !restricted)
        restricted = { kind: 'oauth-restricted', org: a.org, login, url: `https://github.com/settings/connections/applications/${loadSettings().githubClientId}` }
    }
    return restricted ?? { kind: 'no-access' }
  })
  ipcMain.handle('github-logout', (_e, login: string) => removeCredential(app.getPath('home'), login))
  ipcMain.handle('github-has-credential', async (_e, login: string) => (await ensureCredentials(), hasCredential(app.getPath('home'), login)))
  ipcMain.handle('local-repos', async (_e, rescan?: boolean) => {
    // Usual places people keep code, plus any folder added in settings. Tests point this at a temp dir.
    const home = app.getPath('home')
    const roots = process.env.GITCLIENT_SCAN_ROOTS
      ? process.env.GITCLIENT_SCAN_ROOTS.split(delimiter)
      : [...['Documents', 'Desktop', 'Developer', 'Projects', 'projects', 'code', 'Code', 'src', 'repos', 'GitHub', 'git', 'work'].map((d) => join(home, d)), ...(loadSettings().scanRoots ?? [])]
    const cached = prefs().localRepos as { repos: unknown[]; at: number } | undefined
    if (!rescan && cached) return { repos: cached.repos, roots }
    const paths = new Set([...(await findRepos(roots)), ...loadRecent()])
    const repos = await describeRepos([...paths].filter((p) => existsSync(p)))
    setPref('localRepos', { repos, at: Date.now() })
    return { repos, roots }
  })
  ipcMain.handle('recent-repos', () => loadRecent())
  ipcMain.handle('remove-recent', (_e, p: string) => saveRecent(loadRecent().filter((x) => x !== p)))
  ipcMain.handle('snapshot', async (_e, repo: string, filter?: GraphFilter) => {
    touchRecent(repo)
    return snapshot(repo, filter)
  })
  ipcMain.handle('commit-detail', (_e, repo: string, hash: string) => commitDetail(repo, hash))
  ipcMain.handle('diff', (_e, repo: string, src: DiffSource, opts?: DiffOptions) => diff(repo, src, opts))
  ipcMain.handle('changed-files', (_e, repo: string, from: string, to: string | null) => changedFiles(repo, from, to))
  ipcMain.handle('rebase-todo', (_e, repo: string, onto: string, branch?: string) => rebaseTodo(repo, onto, branch))
  ipcMain.handle('rebase-interactive', (_e, repo: string, onto: string, steps: RebaseStep[]) =>
    rebaseInteractive(repo, onto, steps, { node: process.execPath, script: editorScript(), tmpDir: mkdtempSync(join(tmpdir(), 'gitclient-rebase-')) })
  )
  ipcMain.on('show-in-folder', (_e, repo: string, p: string) => shell.showItemInFolder(p === '.' ? repo : insideRepo(repo, p)))
  ipcMain.on('zoom', (e, step: number) => e.sender.setZoomLevel(step === 0 ? 0 : e.sender.getZoomLevel() + step * 0.5))
  ipcMain.handle('file-history', (_e, repo: string, path: string) => fileHistory(repo, path))
  ipcMain.handle('blob', (_e, repo: string, rev: string | null, path: string) => blobDataUrl(repo, rev, path))
  ipcMain.handle('lfs', (_e, repo: string) => lfsInfo(repo))
  ipcMain.handle('search-commits', (_e, repo: string, kind: 'path' | 'code', q: string) => searchCommits(repo, kind, q))
  ipcMain.handle('blame', (_e, repo: string, path: string, rev?: string) => blame(repo, path, rev))
  // Remote commands: one at a time per repo, duplicate fetches joined, progress streamed to the window.
  const remote = createNetQueue(async (repo, args, input) => {
    await ensureCredentials()
    const sub = gitSubcommand(args)
    if (!['fetch', 'pull', 'push'].includes(sub) || args.includes('--quiet')) return git(repo, args, input)
    const i = args.indexOf(sub)
    let last = 0
    const r = await git(repo, [...args.slice(0, i + 1), '--progress', ...args.slice(i + 1)], input, {}, (chunk) => {
      const p = lastProgress(chunk)
      if (p && Date.now() - last > 200) {
        last = Date.now()
        sendToWindow('git-progress', repo, p)
      }
    })
    sendToWindow('git-progress', repo, null)
    return { ...r, err: stripProgress(r.err) }
  })
  ipcMain.handle('git', (_e, repo: string, args: string[], input?: string) =>
    NETWORK.has(gitSubcommand(args)) ? remote(repo, args, input) : git(repo, args, input)
  )
  ipcMain.handle('apply-patch', (_e, repo: string, patch: string, opts) => applyPatch(repo, patch, opts))
  ipcMain.handle('clone', async (_e, url: string, dir: string, configArgs: string[] = []) => {
    await ensureCredentials()
    const name = basename(url.replace(/\/+$/, '').replace(/\.git$/, ''))
    const path = join(dir, name)
    // Already cloned there: just open it instead of failing.
    if (existsSync(path) && (await isRepo(path))) {
      const urls = (await git(path, ['remote', '-v'])).out
      if (urls.includes(url)) {
        touchRecent(path)
        return { ok: true, out: '', err: '', path, existed: true }
      }
    }
    const cfg = configArgs.flatMap((kv) => ['-c', kv])
    const r = await git(dir, [...cfg, 'clone', '--progress', url, name])
    if (r.ok) touchRecent(path)
    return { ...r, path: r.ok ? path : undefined }
  })
  ipcMain.handle('init', (_e, dir: string) => git(dir, ['init']))
  ipcMain.handle('append-ignore', (_e, repo: string, pattern: string) => {
    const f = join(repo, '.gitignore')
    const cur = existsSync(f) ? readFileSync(f, 'utf8') : ''
    appendFileSync(f, (cur && !cur.endsWith('\n') ? '\n' : '') + pattern + '\n')
  })
  ipcMain.on('watch', (_e, repo: string) => watchRepo(repo))
  ipcMain.on('unwatch', (_e, repo: string) => unwatchRepo(repo))
  ipcMain.on('set-lang', (_e, l: string) => (lang = l === 'tr' ? 'tr' : 'en'))
  ipcMain.handle('claude-commit-message', async (_e, repo: string) => {
    const d = await stagedDiff(repo)
    if (!d.trim()) return { ok: false, out: '', err: msg().nothingStaged }
    const prompt =
      'Write a git commit message for the staged diff on stdin. Follow the style of recent commits in this repo ' +
      '(check `git log -n 15 --format=%s` if useful). Output ONLY the commit message: a concise subject line, ' +
      'optionally a blank line and a short body. No code fences, no commentary.'
    return runClaude(repo, prompt, d.slice(0, 200_000))
  })

  ipcMain.handle('claude-run', (_e, repo: string, prompt: string, input: string) => runClaude(repo, prompt, input))
  ipcMain.handle('read-file', (_e, repo: string, p: string) => readFileSync(insideRepo(repo, p), 'utf8'))
  ipcMain.handle('write-file', (_e, repo: string, p: string, content: string) => writeFileSync(insideRepo(repo, p), content))

  ipcMain.on('pty-spawn', (e, id: string, cwd: string, cols: number, rows: number, command?: string) => {
    terms.get(id)?.kill()
    const { file, args } = defaultShell()
    let t: pty.IPty
    try {
      t = pty.spawn(file, args, {
        name: 'xterm-256color',
        cols,
        rows,
        cwd,
        env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' } as Record<string, string>
      })
    } catch (err) {
      if (!e.sender.isDestroyed()) {
        e.sender.send('pty-data', id, `\x1b[31m${file}: ${String(err)}\x1b[0m\r\n`)
        e.sender.send('pty-exit', id)
      }
      return
    }
    terms.set(id, t)
    // node-pty calls these from native code: an exception escaping here aborts the whole process
    // (e.g. a send to a webContents destroyed during shutdown), so they must never throw.
    const sender = e.sender
    const safeSend = (channel: string, ...args: unknown[]): void => {
      try {
        if (!quitting && !sender.isDestroyed()) sender.send(channel, ...args)
      } catch {
        /* window gone */
      }
    }
    t.onData((d) => safeSend('pty-data', id, d))
    t.onExit(() => {
      if (terms.get(id) === t) terms.delete(id)
      safeSend('pty-exit', id)
    })
    if (command) setTimeout(() => t.write((command === 'claude' ? CLAUDE_BIN : command) + '\r'), 300)
  })
  ipcMain.on('pty-write', (_e, id: string, data: string) => terms.get(id)?.write(data))
  ipcMain.on('pty-resize', (_e, id: string, cols: number, rows: number) => {
    try {
      terms.get(id)?.resize(cols, rows)
    } catch {
      /* pty already gone */
    }
  })
  ipcMain.on('pty-kill', (_e, id: string) => {
    terms.get(id)?.kill()
    terms.delete(id)
  })
}

function createWindow(): void {
  const bounds = prefs().windowBounds as { x: number; y: number; width: number; height: number } | undefined
  win = new BrowserWindow({
    width: bounds?.width ?? 1500,
    height: bounds?.height ?? 950,
    ...(bounds ? { x: bounds.x, y: bounds.y } : {}),
    minWidth: 1000,
    minHeight: 600,
    backgroundColor: '#1b1d23',
    title: 'GitClient',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    ...(process.platform !== 'darwin' && existsSync(ICON) ? { icon: ICON } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true
    }
  })
  const saveBounds = (): void => {
    if (win && !win.isDestroyed() && !win.isMinimized() && !win.isFullScreen()) setPref('windowBounds', win.getBounds())
  }
  win.on('resize', saveBounds)
  win.on('move', saveBounds)
  if (prefs().windowMaximized) win.maximize()
  win.on('maximize', () => setPref('windowMaximized', true))
  win.on('unmaximize', () => setPref('windowMaximized', false))
  // Window gone: stop everything that would still try to talk to it.
  win.on('closed', () => {
    flushPrefs()
    win = null
    for (const [repo, w] of watchers) {
      if (w.timer) clearTimeout(w.timer)
      w.w.close()
      watchers.delete(repo)
    }
    for (const t of terms.values()) t.kill()
    terms.clear()
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })
  // Dev aid: GITCLIENT_SHOT=out.png [GITCLIENT_REPO=path] captures the window after load, then quits.
  const shot = process.env.GITCLIENT_SHOT
  if (shot) {
    win.webContents.on('console-message', (...a: unknown[]) => console.log('[renderer]', ...a.slice(1).map((x) => (typeof x === 'object' ? (x as { message?: string }).message ?? '' : x))))
    win.webContents.once('did-finish-load', async () => {
      setTimeout(async () => {
        if (process.env.GITCLIENT_JS) await win!.webContents.executeJavaScript(process.env.GITCLIENT_JS)
        setTimeout(async () => {
          const img = await win!.webContents.capturePage()
          writeFileSync(shot, img.toPNG())
          app.quit()
        }, Number(process.env.GITCLIENT_JS_WAIT ?? 0))
      }, 3000)
    })
  }
  const query = process.env.GITCLIENT_REPO ? { repo: process.env.GITCLIENT_REPO } : undefined
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL + (query ? `?repo=${encodeURIComponent(query.repo)}` : ''))
  else win.loadFile(join(__dirname, '../renderer/index.html'), { query })
}

app.whenReady().then(() => {
  if (process.platform === 'darwin' && !app.isPackaged && existsSync(ICON)) app.dock?.setIcon(ICON)
  ensureSpawnHelper()
  registerIpc()
  void ensureCredentials()
  // GitHub access tokens can live only 8 hours: keep the keychain fresh for the terminal too
  setInterval(() => void ensureCredentials(), 10 * 60 * 1000)
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// Terminals must be dead before Node tears down its environment; a pty exit callback firing during
// teardown aborts Electron ("Electron quit unexpectedly"). Kill them, wait for their exits, then quit.
let quitting = false
app.on('before-quit', (e) => {
  flushPrefs()
  if (!terms.size) return
  e.preventDefault()
  quitting = true
  const pending = [...terms.values()]
  terms.clear()
  let left = pending.length
  const done = (): void => {
    if (--left === 0) setImmediate(() => app.quit())
  }
  for (const t of pending) {
    t.onExit(done)
    try {
      t.kill()
    } catch {
      done()
    }
  }
  setTimeout(() => app.exit(0), 1500) // never hang on a stuck child
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
