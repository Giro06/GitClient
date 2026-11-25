import { contextBridge, ipcRenderer } from 'electron'
import type { Api } from '../shared/types'

function listen<T extends unknown[]>(channel: string, cb: (...args: T) => void): () => void {
  const h = (_e: unknown, ...args: unknown[]): void => cb(...(args as T))
  ipcRenderer.on(channel, h)
  return () => ipcRenderer.removeListener(channel, h)
}

const api: Api = {
  openRepoDialog: () => ipcRenderer.invoke('open-repo-dialog'),
  pickDirectory: () => ipcRenderer.invoke('pick-directory'),
  recentRepos: () => ipcRenderer.invoke('recent-repos'),
  localRepos: (rescan) => ipcRenderer.invoke('local-repos', rescan),
  removeRecent: (p) => ipcRenderer.invoke('remove-recent', p),
  snapshot: (repo, filter) => ipcRenderer.invoke('snapshot', repo, filter),
  commitDetail: (repo, hash) => ipcRenderer.invoke('commit-detail', repo, hash),
  diff: (repo, src, opts) => ipcRenderer.invoke('diff', repo, src, opts),
  changedFiles: (repo, from, to) => ipcRenderer.invoke('changed-files', repo, from, to),
  rebaseTodo: (repo, onto, branch) => ipcRenderer.invoke('rebase-todo', repo, onto, branch),
  rebaseInteractive: (repo, onto, steps) => ipcRenderer.invoke('rebase-interactive', repo, onto, steps),
  showInFolder: (repo, path) => ipcRenderer.send('show-in-folder', repo, path),
  zoom: (step) => ipcRenderer.send('zoom', step),
  fileHistory: (repo, path) => ipcRenderer.invoke('file-history', repo, path),
  blob: (repo, rev, path) => ipcRenderer.invoke('blob', repo, rev, path),
  lfs: (repo) => ipcRenderer.invoke('lfs', repo),
  searchCommits: (repo, kind, q) => ipcRenderer.invoke('search-commits', repo, kind, q),
  activity: () => ipcRenderer.invoke('activity'),
  onActivity: (cb) => listen<[import('../shared/types').ActivityEntry]>('activity', cb),
  onGitProgress: (cb) => listen<[string, string | null]>('git-progress', cb),
  blame: (repo, path, rev) => ipcRenderer.invoke('blame', repo, path, rev),
  git: (repo, args, input) => ipcRenderer.invoke('git', repo, args, input),
  applyPatch: (repo, patch, opts) => ipcRenderer.invoke('apply-patch', repo, patch, opts),
  clone: (url, dir, configArgs) => ipcRenderer.invoke('clone', url, dir, configArgs),
  init: (dir) => ipcRenderer.invoke('init', dir),
  appendIgnore: (repo, pattern) => ipcRenderer.invoke('append-ignore', repo, pattern),
  watch: (repo) => ipcRenderer.send('watch', repo),
  unwatch: (repo) => ipcRenderer.send('unwatch', repo),
  onRepoChanged: (cb) => listen<[string]>('repo-changed', cb),
  setLang: (lang) => ipcRenderer.send('set-lang', lang),
  loadProfiles: () => ipcRenderer.invoke('load-profiles'),
  saveProfiles: (p) => ipcRenderer.invoke('save-profiles', p),
  pickFile: () => ipcRenderer.invoke('pick-file'),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  setSettings: (s) => ipcRenderer.invoke('set-settings', s),
  github: {
    start: () => ipcRenderer.invoke('github-start'),
    wait: (deviceCode) => ipcRenderer.invoke('github-wait', deviceCode),
    cancel: () => ipcRenderer.send('github-cancel'),
    logout: (login) => ipcRenderer.invoke('github-logout', login),
    hasCredential: (login) => ipcRenderer.invoke('github-has-credential', login),
    diagnose: (repo) => ipcRenderer.invoke('github-diagnose', repo),
    pulls: (repo) => ipcRenderer.invoke('github-pulls', repo),
    createPull: (repo, pr) => ipcRenderer.invoke('github-create-pull', repo, pr),
    repos: (login) => ipcRenderer.invoke('github-repos', login)
  },
  claudeCommitMessage: (repo) => ipcRenderer.invoke('claude-commit-message', repo),
  claudeRun: (repo, prompt, input) => ipcRenderer.invoke('claude-run', repo, prompt, input),
  readFile: (repo, path) => ipcRenderer.invoke('read-file', repo, path),
  writeFile: (repo, path, content) => ipcRenderer.invoke('write-file', repo, path, content),
  pty: {
    spawn: (id, cwd, cols, rows, command) => ipcRenderer.send('pty-spawn', id, cwd, cols, rows, command),
    write: (id, data) => ipcRenderer.send('pty-write', id, data),
    resize: (id, cols, rows) => ipcRenderer.send('pty-resize', id, cols, rows),
    kill: (id) => ipcRenderer.send('pty-kill', id),
    onData: (cb) => listen<[string, string]>('pty-data', cb),
    onExit: (cb) => listen<[string]>('pty-exit', cb)
  },
  platform: process.platform,
  prefs: {
    all: () => ipcRenderer.sendSync('prefs-all'),
    set: (key, value) => ipcRenderer.send('prefs-set', key, value)
  }
}

contextBridge.exposeInMainWorld('api', api)
