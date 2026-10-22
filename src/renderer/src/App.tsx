import { useCallback, useEffect, useRef, useState } from 'react'
import type { DiffSource, RepoSnapshot } from '../../shared/types'
import { api } from './api'
import { onClaudeSend } from './bridge'
import { CommitPanel } from './components/CommitPanel'
import { DiffView } from './components/DiffView'
import { GraphView } from './components/GraphView'
import { MergeTool } from './components/MergeTool'
import { Sidebar } from './components/Sidebar'
import { TabBar } from './components/TabBar'
import { TerminalPanel } from './components/TerminalPanel'
import { Toolbar } from './components/Toolbar'
import { Welcome } from './components/Welcome'
import { WipPanel } from './components/WipPanel'
import { applyProfile } from './components/Profiles'
import { explainGitError } from './gitErrors'
import { t } from './i18n'
import { RepoContext, Selection } from './repo'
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
    const saved = JSON.parse(localStorage.getItem('tabs') ?? 'null') as { repos: (string | null)[]; active: number } | null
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

  useEffect(() => {
    localStorage.setItem('tabs', JSON.stringify({ repos: tabs.map((x) => x.repo), active: tabs.findIndex((x) => x.id === active) }))
  }, [tabs, active])

  const setActive = (id: string): void => setState((s) => ({ ...s, active: id }))
  const addTab = (repo: string | null = null): void =>
    setState((s) => {
      const existing = repo && s.tabs.find((x) => x.repo === repo)
      if (existing) return { ...s, active: existing.id }
      const tab = { id: newId(), repo }
      return { tabs: [...s.tabs, tab], active: tab.id }
    })
  const closeTab = (id: string): void =>
    setState((s) => {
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
      if (mod && e.key === 't') {
        e.preventDefault()
        addTab()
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
      <TabBar tabs={tabs} active={active} onSelect={setActive} onClose={closeTab} onAdd={() => addTab()} onMove={moveTab} />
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
  const [busy, setBusy] = useState<string | null>(null)
  const [termOpen, setTermOpen] = useState(false)
  const [termHeight, setTermHeight] = useState(300)
  const loadSeq = useRef(0)
  const activeRef = useRef(active)
  activeRef.current = active

  const refresh = useCallback(async () => {
    const seq = ++loadSeq.current
    try {
      const s = await api.snapshot(repo)
      if (seq === loadSeq.current) setSnap(s)
    } catch (e) {
      ui.toast(t('repoReadFailed', { e: String(e) }), 'error')
      onLost()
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

  const snapRef = useRef<RepoSnapshot | null>(null)
  snapRef.current = snap

  const run = useCallback(
    async (label: string, args: string[], opts?: { input?: string; quiet?: boolean }) => {
      setBusy(label)
      try {
        const r = await api.git(repo, args, opts?.input)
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
    setDiff(d)
  }
  const openMerge = (p: string | null): void => {
    setDiff(null)
    setMergeFile(p)
  }

  return (
    <RepoContext.Provider value={{ repo, snap, active, selection, select: setSelection, diff, openDiff, mergeFile, openMerge, refresh, busy, run, reportError }}>
      <div className="app">
        <Toolbar onClose={onClose} onSwitch={onOpenRepo} termOpen={termOpen} toggleTerm={() => setTermOpen((o) => !o)} />
        <div className="main">
          <Sidebar />
          <div className="center">
            <div className="center-top">
              {mergeFile ? <MergeTool key={mergeFile} path={mergeFile} /> : diff ? <DiffView key={JSON.stringify(diff)} /> : <GraphView />}
            </div>
            <TerminalPanel open={termOpen} height={termHeight} setHeight={setTermHeight} onClose={() => setTermOpen(false)} />
          </div>
          <div className="right">{selection?.kind === 'wip' ? <WipPanel /> : selection?.kind === 'commit' ? <CommitPanel hash={selection.hash} /> : null}</div>
        </div>
      </div>
    </RepoContext.Provider>
  )
}
