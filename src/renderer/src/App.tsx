import { useCallback, useEffect, useRef, useState } from 'react'
import type { DiffSource, GitResult, GraphFilter, LfsInfo, PullRequest, RepoSnapshot } from '../../shared/types'
import { api } from './api'
import { onClaudeSend } from './bridge'
import { CommitPanel } from './components/CommitPanel'
import { ComparePanel, MultiPanel } from './components/MultiPanel'
import { Palette } from './components/Palette'
import { RebasePanel } from './components/RebasePanel'
import { Incoming, IncomingBanner } from './components/IncomingBanner'
import { ShortcutsModal } from './components/ShortcutsModal'
import { PrDialog } from './components/PrDialog'
import { DiffView } from './components/DiffView'
import { FileView } from './components/FileView'
import { GraphView } from './components/GraphView'
import { MergeTool } from './components/MergeTool'
import { Sidebar } from './components/Sidebar'
import { TabBar } from './components/TabBar'
import { TerminalPanel } from './components/TerminalPanel'
import { Toolbar } from './components/Toolbar'
import { RepoHub } from './components/RepoHub'
import { Welcome } from './components/Welcome'
import { WipPanel } from './components/WipPanel'
import { applyProfile } from './components/Profiles'
import { Draft, emptyDraft } from './commit'
import { explainGitError } from './gitErrors'
import { getPref, setPref } from './prefs'
import { backupBeforeDiscard, captureState, restoreDiscard, restoreState, sameState, UndoEntry, undoKindFor } from './undo'
import { t } from './i18n'
import { FileViewState, Layout, RebasePlan, RepoContext, Selection } from './repo'
import { ToastAction, UiProvider, useUi } from './ui'

export interface Tab {
  id: string
  repo: string | null // null = "new tab" welcome page
}

const newId = (): string => Math.random().toString(36).slice(2, 10)

function loadTabs(): { tabs: Tab[]; active: string } {
  const fromQuery = new URLSearchParams(location.search).get('repo')
  if (fromQuery) {
    const tab = { id: newId(), repo: fromQuery }
    return { tabs: [tab], active: tab.id }
  }
  try {
    const saved = getPref<{ repos: (string | null)[]; active: number } | null>('tabs', null)
    if (saved?.repos.length) {
      const tabs = saved.repos.map((repo) => ({ id: newId(), repo }))
      return { tabs, active: tabs[Math.min(saved.active, tabs.length - 1)].id }
    }
  } catch {
    /* corrupt storage: start fresh */
  }
  const tab = { id: newId(), repo: null }
  return { tabs: [tab], active: tab.id }
}

export default function App() {
  return (
    <UiProvider>
      <Shell />
    </UiProvider>
  )
}

function Shell() {
  const [{ tabs, active }, setState] = useState(loadTabs)
  const [hubOpen, setHubOpen] = useState(false)
  useEffect(() => {
    const h = (): void => setHubOpen((o) => !o)
    window.addEventListener('toggle-hub', h)
    return () => window.removeEventListener('toggle-hub', h)
  }, [])

  useEffect(() => {
    setPref('tabs', { repos: tabs.map((x) => x.repo), active: tabs.findIndex((x) => x.id === active) })
  }, [tabs, active])

  const setActive = (id: string): void => setState((s) => ({ ...s, active: id }))
  const addTab = (repo: string | null = null): void =>
    setState((s) => {
      const existing = repo && s.tabs.find((x) => x.repo === repo)
      if (existing) return { ...s, active: existing.id }
      const tab = { id: newId(), repo }
      return { tabs: [...s.tabs, tab], active: tab.id }
    })
  const closedRef = useRef<(string | null)[]>([])
  const closeTab = (id: string): void =>
    setState((s) => {
      const closing = s.tabs.find((x) => x.id === id)
      if (closing) closedRef.current.push(closing.repo)
      const i = s.tabs.findIndex((x) => x.id === id)
      const rest = s.tabs.filter((x) => x.id !== id)
      if (!rest.length) {
        const tab = { id: newId(), repo: null }
        return { tabs: [tab], active: tab.id }
      }
      return { tabs: rest, active: s.active === id ? rest[Math.max(0, i - 1)].id : s.active }
    })
  const setTabRepo = (id: string, repo: string | null): void =>
    setState((s) => {
      const existing = repo && s.tabs.find((x) => x.repo === repo && x.id !== id)
      if (existing) return { tabs: s.tabs.filter((x) => x.id !== id), active: existing.id }
      return { ...s, tabs: s.tabs.map((x) => (x.id === id ? { ...x, repo } : x)) }
    })
  const closeOthers = (id: string): void =>
    setState((s) => {
      s.tabs.filter((x) => x.id !== id).forEach((x) => closedRef.current.push(x.repo))
      return { tabs: s.tabs.filter((x) => x.id === id), active: id }
    })
  const closeRight = (id: string): void =>
    setState((s) => {
      const i = s.tabs.findIndex((x) => x.id === id)
      s.tabs.slice(i + 1).forEach((x) => closedRef.current.push(x.repo))
      const tabs = s.tabs.slice(0, i + 1)
      return { tabs, active: tabs.some((x) => x.id === s.active) ? s.active : id }
    })
  const reopenClosed = (): void => {
    if (!closedRef.current.length) return
    const repo = closedRef.current.pop()!
    if (repo) addTab(repo)
    else setState((s) => {
      const tab = { id: newId(), repo: null }
      return { tabs: [...s.tabs, tab], active: tab.id }
    })
  }
  const moveTab = (from: number, to: number): void =>
    setState((s) => {
      const list = [...s.tabs]
      const [tab] = list.splice(from, 1)
      list.splice(to, 0, tab)
      return { ...s, tabs: list }
    })

  // Cmd/Ctrl+T new tab, Cmd/Ctrl+W close tab, Ctrl+Tab cycle.
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      const mod = e.metaKey || e.ctrlKey
      if (mod && !e.shiftKey && e.key === 't') {
        e.preventDefault()
        addTab()
      } else if (mod && e.shiftKey && e.key.toLowerCase() === 't') {
        e.preventDefault()
        reopenClosed()
      } else if (mod && e.key === 'w') {
        e.preventDefault()
        closeTab(active)
      } else if (e.ctrlKey && e.key === 'Tab') {
        e.preventDefault()
        const i = tabs.findIndex((x) => x.id === active)
        setActive(tabs[(i + (e.shiftKey ? tabs.length - 1 : 1)) % tabs.length].id)
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  return (
    <div className="shell">
      <TabBar
        tabs={tabs}
        active={active}
        onSelect={setActive}
        onClose={closeTab}
        onAdd={() => addTab()}
        onMove={moveTab}
        onCloseOthers={closeOthers}
        onCloseRight={closeRight}
        onReopen={reopenClosed}
        canReopen={closedRef.current.length > 0}
        hubOpen={hubOpen}
        onToggleHub={() => setHubOpen((o) => !o)}
      />
      {hubOpen && (
        <div className="hub-drawer-backdrop" onMouseDown={() => setHubOpen(false)} onKeyDown={(e) => e.key === 'Escape' && setHubOpen(false)}>
          <aside className="hub-drawer" onMouseDown={(e) => e.stopPropagation()}>
            <RepoHub
              openRepos={tabs.map((x) => x.repo).filter((x): x is string => !!x)}
              onOpen={(p) => {
                setHubOpen(false)
                addTab(p)
              }}
            />
          </aside>
        </div>
      )}
      {/* Inactive tabs stay mounted so their terminals and state survive tab switches. */}
      {tabs.map((tab) => (
        <div key={tab.id} className="tab-page" style={{ display: tab.id === active ? 'flex' : 'none' }}>
          {tab.repo ? (
            <RepoView
              repo={tab.repo}
              active={tab.id === active}
              onClose={() => closeTab(tab.id)}
              onOpenRepo={(p) => addTab(p)}
              onLost={() => setTabRepo(tab.id, null)}
            />
          ) : (
            <Welcome onOpen={(p) => setTabRepo(tab.id, p)} />
          )}
        </div>
      ))}
    </div>
  )
}

interface RepoViewProps {
  repo: string
  active: boolean
  onClose(): void
  onOpenRepo(path: string): void
  onLost(): void
}

function RepoView({ repo, active, onClose, onOpenRepo, onLost }: RepoViewProps) {
  const ui = useUi()
  const [snap, setSnap] = useState<RepoSnapshot | null>(null)
  const [selection, setSelection] = useState<Selection>(null)
  const [diff, setDiff] = useState<DiffSource | null>(null)
  const [mergeFile, setMergeFile] = useState<string | null>(null)
  const [fileView, setFileView] = useState<FileViewState | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [progress, setProgress] = useState<string | null>(null)
  useEffect(() => api.onGitProgress((r, p) => r === repo && setProgress(p)), [repo])
  // Panel layout is remembered per repo.
  const saved = getPref<{ termOpen?: boolean; termHeight?: number }>(`repo:${repo}`, {})
  const [termOpen, setTermOpen] = useState(!!saved.termOpen)
  const [termHeight, setTermHeight] = useState(saved.termHeight ?? 300)
  useEffect(() => setPref(`repo:${repo}`, { termOpen, termHeight }), [repo, termOpen, termHeight])
  // Graph filter (hide / solo) per repo; layout (panels, columns) for the whole app.
  const [filter, setFilterState] = useState<GraphFilter>(() => getPref<GraphFilter>(`filter:${repo}`, { hidden: [], solo: [] }))
  const setFilter = (f: GraphFilter): void => {
    setFilterState(f)
    setPref(`filter:${repo}`, f)
  }
  const [layout, setLayoutState] = useState<Layout>(() => getPref<Layout>('layout', { sidebar: true, right: true, columns: { author: true, date: true, sha: true } }))
  const setLayout = (l: Layout): void => {
    setLayoutState(l)
    setPref('layout', l)
  }
  const [rebasePlan, setRebasePlan] = useState<RebasePlan | null>(null)
  const [incoming, setIncoming] = useState<Incoming | null>(null)
  const [prs, setPrs] = useState<PullRequest[] | null>(null)
  const [prDialog, setPrDialog] = useState<string | null>(null)
  const [lfs, setLfs] = useState<LfsInfo | null>(null)
  const reloadLfs = async (): Promise<void> => setLfs(await api.lfs(repo))
  useEffect(() => {
    reloadLfs()
  }, [repo]) // eslint-disable-line react-hooks/exhaustive-deps
  const reloadPrs = async (): Promise<void> => {
    const r = await api.github.pulls(repo)
    setPrs(r.ok ? r.prs : null)
  }
  useEffect(() => {
    reloadPrs()
    reloadLfs()
  }, [repo]) // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraftState] = useState<Draft>(() => emptyDraft(repo))
  const setDraft = (patch: Partial<Draft>): void =>
    setDraftState((d) => {
      const next = { ...d, ...patch }
      sessionStorage.setItem(`msg:${repo}`, next.subject)
      return next
    })
  const [palette, setPalette] = useState(false)
  const [shortcuts, setShortcuts] = useState(false)
  const loadSeq = useRef(0)
  const activeRef = useRef(active)
  activeRef.current = active

  const snapRef = useRef<RepoSnapshot | null>(null)
  snapRef.current = snap
  const filterRef = useRef(filter)
  filterRef.current = filter
  useEffect(() => {
    if (snapRef.current) refresh()
  }, [filter]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Reload the snapshot; also returns it, since state (and snapRef) only update on the next render. */
  const refresh = useCallback(async (): Promise<RepoSnapshot | null> => {
    const seq = ++loadSeq.current
    try {
      const s = await api.snapshot(repo, filterRef.current)
      if (seq === loadSeq.current) setSnap(s)
      return s
    } catch (e) {
      ui.toast(t('repoReadFailed', { e: String(e) }), 'error')
      onLost()
      return null
    }
  }, [repo, ui]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    refresh()
    api.watch(repo)
    const off = api.onRepoChanged((changed) => changed === repo && refresh())
    return () => {
      off()
      api.unwatch(repo)
    }
  }, [repo]) // eslint-disable-line react-hooks/exhaustive-deps

  // Refresh when coming back to a tab: cheap and catches anything the watcher missed.
  useEffect(() => {
    if (active) refresh()
  }, [active]) // eslint-disable-line react-hooks/exhaustive-deps

  // Any "ask Claude" action opens this tab's terminal panel (only the visible tab reacts).
  useEffect(() => onClaudeSend(() => activeRef.current && setTermOpen(true)), [])


  // Undo / redo stacks for this repo (in memory; a fresh session starts empty).
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([])
  const [redoStack, setRedoStack] = useState<UndoEntry[]>([])
  const gitFn = useCallback((args: string[], input?: string) => api.git(repo, args, input), [repo])
  const pushUndo = (e: UndoEntry): void => {
    setUndoStack((s) => [...s.slice(-49), e])
    setRedoStack([])
  }

  const run = useCallback(
    async (label: string, args: string[], opts?: { input?: string; quiet?: boolean }) => {
      setBusy(label)
      try {
        const kind = undoKindFor(args)
        const before = kind ? await captureState(gitFn) : null
        const r = await api.git(repo, args, opts?.input)
        if (before && kind) {
          const after = await captureState(gitFn)
          if (!sameState(before, after)) {
            const msg = kind === 'commit' && opts?.input ? `: ${opts.input.split('\n')[0].slice(0, 50)}` : ''
            pushUndo({ label: label + msg, kind, before, after })
          }
        }
        if (!r.ok && !opts?.quiet) reportError(label, (r.err || r.out).trim())
        else if (r.ok && !opts?.quiet && /^(Push|Pull|Fetch|Force push)/.test(label)) ui.toast(t('opDone', { label }), 'success')
        return r
      } finally {
        setBusy(null)
        await refresh()
      }
    },
    [repo, refresh, ui]
  )

  /** Record undo for an operation that does not go through run() (scripted interactive rebases). */
  const track = async (label: string, fn: () => Promise<GitResult>): Promise<GitResult> => {
    setBusy(label)
    const before = await captureState(gitFn)
    const r = await fn()
    const after = await captureState(gitFn)
    if (!sameState(before, after)) pushUndo({ label, kind: 'refs', before, after })
    setBusy(null)
    await refresh()
    return r
  }

  /** Run a destructive discard with a backup of the uncommitted work, so Undo can bring it back. */
  const discard = async (label: string, untracked: string[], fn: () => Promise<void>): Promise<void> => {
    const before = await captureState(gitFn)
    const backup = await backupBeforeDiscard(gitFn, (p) => api.readFile(repo, p), untracked)
    await fn()
    pushUndo({ label, kind: 'discard', before, after: before, backup })
    await refresh()
  }

  const undo = async (): Promise<void> => {
    const e = undoStack[undoStack.length - 1]
    if (!e) return
    setBusy(t('undo'))
    const r = e.kind === 'discard' ? await restoreDiscard(gitFn, (p, c) => api.writeFile(repo, p, c), e.backup!) : await restoreState(gitFn, e.before, e.kind === 'commit')
    setBusy(null)
    if (r.ok) {
      setUndoStack((s) => s.slice(0, -1))
      if (e.kind !== 'discard') setRedoStack((s) => [...s, e])
      ui.toast(t('undone', { label: e.label }), 'success')
    } else reportError(t('undo'), (r.err || r.out).trim())
    await refresh()
  }

  const redo = async (): Promise<void> => {
    const e = redoStack[redoStack.length - 1]
    if (!e) return
    setBusy(t('redo'))
    const r = await restoreState(gitFn, e.after, e.kind === 'commit')
    setBusy(null)
    if (r.ok) {
      setRedoStack((s) => s.slice(0, -1))
      setUndoStack((s) => [...s, e])
      ui.toast(t('redone', { label: e.label }), 'success')
    } else reportError(t('redo'), (r.err || r.out).trim())
    await refresh()
  }

  // GitKraken key bindings (⌘ on mac, Ctrl elsewhere). Typing in a field or the terminal wins, except
  // for the few bindings that make sense there (commit, palette).
  useEffect(() => {
    if (!active) return
    const key = (e: KeyboardEvent): void => {
      const el = document.activeElement as HTMLElement | null
      const typing = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || !!el.closest('.xterm'))
      if (document.querySelector('.modal-backdrop, .menu-backdrop')) return
      const mod = e.metaKey || e.ctrlKey
      const k = e.key.toLowerCase()
      const go = (fn: () => void): void => {
        e.preventDefault()
        fn()
      }
      if (mod && e.shiftKey && k === 'p') return go(() => setPalette(true))
      if (mod && e.shiftKey && k === 'o') return go(() => window.dispatchEvent(new Event('toggle-hub')))
      if (mod && (k === '=' || k === '+')) return go(() => api.zoom(1))
      if (mod && k === '-') return go(() => api.zoom(-1))
      if (mod && k === '0') return go(() => api.zoom(0))
      if (k === 'escape' && !mod) {
        const el2 = document.activeElement as HTMLElement | null
        if (el2?.tagName === 'INPUT' || el2?.tagName === 'TEXTAREA') return el2.blur()
        if (el2?.closest('.xterm')) return
        return go(() => {
          if (rebasePlanRef.current) setRebasePlan(null)
          else if (mergeFileRef.current) setMergeFile(null)
          else if (fileViewRef.current) setFileView(null)
          else if (diffRef.current) setDiff(null)
          else if (selectionRef.current?.kind === 'multi' || selectionRef.current?.kind === 'compare') setSelection(null)
        })
      }
      if (typing) return
      if (mod && k === 'z') return go(() => (e.shiftKey ? redo() : undo()))
      if (mod && k === 'y') return go(() => redo())
      if (mod && k === 'j') return go(() => setLayout({ ...layoutRef.current, sidebar: !layoutRef.current.sidebar }))
      if (mod && k === 'k') return go(() => setLayout({ ...layoutRef.current, right: !layoutRef.current.right }))
      if (mod && k === '/') return go(() => setShortcuts(true))
      if (mod && k === 'f') return go(() => document.querySelector<HTMLInputElement>('.tab-page:not([style*="none"]) .g-search input')?.focus())
      if (mod && e.shiftKey && k === 'm') return go(() => {
        setSelection({ kind: 'wip' })
        setTimeout(() => document.querySelector<HTMLInputElement>('.tab-page:not([style*="none"]) .commit-subject')?.focus(), 50)
      })
      if (mod && !e.shiftKey && k === 'l') return go(() => window.dispatchEvent(new CustomEvent('gc-action', { detail: 'fetch' })))
      if (mod && !e.shiftKey && k === 'b') return go(() => window.dispatchEvent(new CustomEvent('gc-action', { detail: 'branch' })))
      if (mod && e.shiftKey && k === 's') return go(() => window.dispatchEvent(new CustomEvent('gc-action', { detail: 'stageAll' })))
      if (mod && e.shiftKey && k === 'u') return go(() => window.dispatchEvent(new CustomEvent('gc-action', { detail: 'unstageAll' })))
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const layoutRef = useRef(layout)
  layoutRef.current = layout
  const rebasePlanRef = useRef(rebasePlan)
  rebasePlanRef.current = rebasePlan
  const mergeFileRef = useRef(mergeFile)
  mergeFileRef.current = mergeFile
  const fileViewRef = useRef(fileView)
  fileViewRef.current = fileView
  const diffRef = useRef(diff)
  diffRef.current = diff
  const selectionRef = useRef(selection)
  selectionRef.current = selection

  // Background fetch (GitKraken's autofetch) for the visible tab; announces new upstream commits.
  const lastFetch = useRef(0)
  const autoFetch = async (): Promise<void> => {
    const s = snapRef.current
    // never fetch in the middle of a user operation or an unfinished merge/rebase
    if (!s || !s.remotes.length || busyRef.current || s.status.op) return
    lastFetch.current = Date.now()
    const before = s.status.behind
    const res = await api.git(repo, ['fetch', '--all', '--prune'])
    if (!res.ok) return // offline / not signed in: stay quiet, the manual Fetch shows the error
    reloadPrs()
    const after = (await refresh())?.status
    if (after?.upstream && after.behind > before) {
      const authors = (await api.git(repo, ['log', '--format=%an', `HEAD..${after.upstream}`])).out.split('\n').filter(Boolean)
      setIncoming({ upstream: after.upstream, count: after.behind, authors: [...new Set(authors)] })
    }
  }
  useEffect(() => {
    if (!active) return
    const minutes = getPref<number>('autoFetchMinutes', 5)
    const every = Number(window.api.prefs.all().autoFetchMs) || minutes * 60_000
    if (!every) return
    // catch up right away when coming back to a tab that has not fetched for a while
    if (Date.now() - lastFetch.current > every) setTimeout(autoFetch, 1500)
    const id = setInterval(autoFetch, every)
    return () => clearInterval(id)
  }, [active, repo]) // eslint-disable-line react-hooks/exhaustive-deps
  // the banner goes away once the commits are pulled in
  useEffect(() => {
    if (incoming && snap && !snap.status.behind) setIncoming(null)
  }, [snap, incoming])
  const busyRef = useRef(busy)
  busyRef.current = busy

  /** Friendly message + one-click fix for common git failures; raw stderr stays visible underneath. */
  const reportError = (label: string, raw: string): void => {
    const ex = explainGitError(raw)
    if (!ex) return ui.toast(`${label}: ${raw}`, 'error')
    const branch = snapRef.current?.status.branch
    const actions: ToastAction[] = []
    if (ex.action === 'signin') actions.push({ label: t('signInGitHub'), onClick: () => window.dispatchEvent(new CustomEvent('open-accounts', { detail: { signin: true } })) })
    if (ex.action === 'setUpstream' && branch) actions.push({ label: `Push -u origin ${branch}`, onClick: () => run('Push', ['push', '-u', 'origin', branch]) })
    if (ex.action === 'pull') actions.push({ label: t('pullRebaseThenPush'), onClick: async () => (await run('Pull', ['pull', '--rebase'])).ok && run('Push', ['push']) })
    if (ex.action === 'commitOrStash') actions.push({ label: t('stash'), onClick: () => run('Stash', ['stash', 'push', '-u']) })
    if (ex.action === 'openWorktree' && ex.params?.path) actions.push({ label: t('wtOpen'), onClick: () => onOpenRepo(ex.params!.path) })
    // "Repository not found" from GitHub hides the real reason; ask the API with each signed-in account.
    if (ex.key === 'errRepoNotFound' || ex.key === 'errNoPermission') {
      api.github.diagnose(repo).then(async (d) => {
        if (d.kind === 'oauth-restricted')
          return ui.toast(`${label}: ${t('errOauthRestricted', { org: d.org, login: d.login })}`, 'error', {
            detail: raw,
            actions: [{ label: t('requestOrgAccess'), onClick: () => window.open(d.url) }]
          })
        if (d.kind === 'sso-required')
          return ui.toast(`${label}: ${t('errSsoRequired', { login: d.login })}`, 'error', { detail: raw, actions: [{ label: t('authorizeSso'), onClick: () => window.open(d.url) }] })
        if (d.kind === 'wrong-account') {
          const p = (await api.loadProfiles()).find((x) => x.githubLogin === d.login)
          if (p)
            return ui.toast(`${label}: ${t('errWrongAccount', { login: d.login })}`, 'error', {
              detail: raw,
              actions: [{ label: t('useAccount', { login: d.login }), onClick: async () => (await applyProfile(repo, p), refresh()) }]
            })
        }
        ui.toast(`${label}: ${t(ex.key, ex.params)}`, 'error', { actions, detail: raw })
      })
      return
    }
    ui.toast(`${label}: ${t(ex.key, ex.params)}`, 'error', { actions, detail: raw })
  }

  // Default selection: WIP when dirty, else HEAD.
  useEffect(() => {
    if (!snap || selection) return
    const dirty = snap.status.staged.length + snap.status.unstaged.length + snap.status.conflicted.length > 0
    if (dirty) setSelection({ kind: 'wip' })
    else if (snap.status.head) setSelection({ kind: 'commit', hash: snap.status.head })
  }, [snap, selection])

  // Leave the merge tool once its file is no longer conflicted.
  useEffect(() => {
    if (mergeFile && snap && !snap.status.conflicted.some((f) => f.path === mergeFile)) setMergeFile(null)
  }, [snap, mergeFile])

  if (!snap) return <div className="loading">{t('loading')}</div>

  const openDiff = (d: DiffSource | null): void => {
    setMergeFile(null)
    setFileView(null)
    setDiff(d)
  }

  const openMerge = (p: string | null): void => {
    setDiff(null)
    setFileView(null)
    setMergeFile(p)
  }
  const openFile = (path: string | null, tab: 'history' | 'blame' = 'history', rev?: string): void => {
    setDiff(null)
    setMergeFile(null)
    setFileView(path ? { path, tab, rev } : null)
  }

  return (
    <RepoContext.Provider
      value={{
        repo,
        snap,
        active,
        selection,
        select: setSelection,
        diff,
        openDiff,
        mergeFile,
        openMerge,
        fileView,
        openFile,
        refresh,
        busy,
        progress,
        run,
        track,
        reportError,
        discard,
        undo: { undo, redo, canUndo: undoStack.at(-1)?.label ?? null, canRedo: redoStack.at(-1)?.label ?? null },
        filter,
        setFilter,
        rebasePlan,
        openRebase: setRebasePlan,
        layout,
        setLayout,
        openPrForBranch: !!prs?.some((p) => p.head === snap.status.branch),
        prs,
        reloadPrs,
        lfs,
        reloadLfs,
        openRepo: onOpenRepo,
        draft,
        setDraft,
        openPrDialog: (branch: string) => setPrDialog(branch)
      }}
    >
      <div className="app">
        <Toolbar onClose={onClose} onSwitch={onOpenRepo} termOpen={termOpen} toggleTerm={() => setTermOpen((o) => !o)} />
        <div className="main">
          {layout.sidebar && <Sidebar />}
          <div className="center">
            {incoming && !rebasePlan && !mergeFile && <IncomingBanner incoming={incoming} onClose={() => setIncoming(null)} />}
            <div className="center-top">
              {rebasePlan ? (
                <RebasePanel key={`${rebasePlan.onto}:${rebasePlan.branch}`} />
              ) : mergeFile ? (
                <MergeTool key={mergeFile} path={mergeFile} />
              ) : fileView ? (
                <FileView key={fileView.path} />
              ) : diff ? (
                <DiffView key={JSON.stringify(diff)} />
              ) : (
                <GraphView />
              )}
            </div>
            <TerminalPanel open={termOpen} height={termHeight} setHeight={setTermHeight} onClose={() => setTermOpen(false)} />
          </div>
          {layout.right && (
            <div className="right">
              {selection?.kind === 'wip' ? (
                <WipPanel />
              ) : selection?.kind === 'commit' ? (
                <CommitPanel hash={selection.hash} />
              ) : selection?.kind === 'multi' ? (
                <MultiPanel hashes={selection.hashes} />
              ) : selection?.kind === 'compare' ? (
                <ComparePanel hash={selection.hash} />
              ) : (
                <div className="panel-empty">{t('selectSomething')}</div>
              )}
            </div>
          )}
        </div>
      </div>
      {palette && <Palette onClose={() => setPalette(false)} onOpenRepo={onOpenRepo} toggleTerm={() => setTermOpen((o) => !o)} />}
      {shortcuts && <ShortcutsModal onClose={() => setShortcuts(false)} />}
      {prDialog && <PrDialog branch={prDialog} onClose={() => setPrDialog(null)} />}
    </RepoContext.Provider>
  )
}
