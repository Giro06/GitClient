import { useEffect, useMemo, useRef, useState } from 'react'
import type { LocalRepo, Profile, RemoteRepo } from '../../../shared/types'
import { api } from '../api'
import { cloneWithAccount } from '../cloning'
import { relTime } from '../format'
import { t } from '../i18n'
import { getPref, setPref } from '../prefs'
import { HubEntry, mergeEntries } from '../hub'
import { useUi } from '../ui'
import { Icon } from './Icon'
import { useProfiles } from './Profiles'

type Filter = 'all' | 'recent' | 'local' | `gh:${string}`

// GitHub lists are fetched once per session (they change rarely and the API is rate limited).
const ghCache = new Map<string, RemoteRepo[]>()

export function RepoHub({ onOpen, openRepos = [], autoFocus = true }: { onOpen(path: string): void; openRepos?: string[]; autoFocus?: boolean }) {
  const ui = useUi()
  const [profiles] = useProfiles()
  const accounts = profiles.filter((p) => p.githubLogin)
  const [local, setLocal] = useState<LocalRepo[] | null>(null)
  const [roots, setRoots] = useState<string[]>([])
  const [scanning, setScanning] = useState(false)
  const [recent, setRecent] = useState<string[]>([])
  const [gh, setGh] = useState<{ account: Profile; repos: RemoteRepo[] }[]>([])
  const [filter, setFilter] = useState<Filter>(() => getPref<Filter>('hubFilter', 'all'))
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const rescan = async (): Promise<void> => {
    setScanning(true)
    const r = await api.localRepos(true)
    setLocal(r.repos)
    setRoots(r.roots)
    setScanning(false)
  }

  useEffect(() => {
    api.recentRepos().then(setRecent)
    // show the cached scan right away, refresh it in the background
    api.localRepos().then((r) => {
      setLocal(r.repos)
      setRoots(r.roots)
      rescan()
    })
  }, [])

  useEffect(() => {
    let live = true
    Promise.all(
      accounts.map(async (account) => {
        const login = account.githubLogin!
        if (!ghCache.has(login)) {
          const r = await api.github.repos(login)
          ghCache.set(login, r.ok ? r.repos : [])
        }
        return { account, repos: ghCache.get(login)! }
      })
    ).then((x) => live && setGh(x))
    return () => {
      live = false
    }
  }, [accounts.map((a) => a.githubLogin).join(',')]) // eslint-disable-line react-hooks/exhaustive-deps

  const entries = useMemo(() => mergeEntries(local ?? [], recent, gh), [local, recent, gh])
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    return entries.filter((e) => {
      if (filter === 'recent' && e.recent === undefined) return false
      if (filter === 'local' && !e.local) return false
      if (filter.startsWith('gh:') && e.remote?.account.githubLogin !== filter.slice(3)) return false
      const hay = `${e.name} ${e.local?.path ?? ''} ${e.remote?.repo.fullName ?? ''} ${e.remote?.repo.description ?? ''}`.toLowerCase()
      return words.every((w) => hay.includes(w))
    })
  }, [entries, filter, q])

  const setF = (f: Filter): void => {
    setFilter(f)
    setPref('hubFilter', f)
    setSel(0)
  }

  const activate = async (e: HubEntry | undefined): Promise<void> => {
    if (!e) return
    if (e.local) return onOpen(e.local.path)
    if (!e.remote) return
    let dir = getPref<string | null>('cloneDir', null)
    if (!dir) {
      dir = await api.pickDirectory()
      if (!dir) return
      setPref('cloneDir', dir)
    }
    setBusy(e.key)
    const res = await cloneWithAccount(e.remote.repo, e.remote.account, dir)
    setBusy(null)
    if (!res.ok || !res.path) return ui.toast(res.err.trim() || t('cloneFailed'), 'error', { detail: res.err })
    ui.toast(res.existed ? t('cloneAlreadyThere', { path: res.path }) : t('cloneDone', { name: e.remote.repo.fullName }), 'success')
    rescan()
    onOpen(res.path)
  }

  const addFolder = async (): Promise<void> => {
    const d = await api.pickDirectory()
    if (!d) return
    const s = await api.getSettings()
    await api.setSettings({ scanRoots: [...new Set([...(s.scanRoots ?? []), d])] })
    rescan()
  }

  const counts = {
    recent: entries.filter((e) => e.recent !== undefined).length,
    local: entries.filter((e) => e.local).length
  }

  return (
    <div className="hub">
      <div className="hub-search">
        <Icon name="search" size={14} />
        <input
          autoFocus={autoFocus}
          placeholder={t('hubSearch')}
          value={q}
          onChange={(e) => {
            setQ(e.target.value)
            setSel(0)
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setSel((s) => Math.min(shown.length - 1, s + 1))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setSel((s) => Math.max(0, s - 1))
            } else if (e.key === 'Enter') activate(shown[sel])
          }}
        />
        <button className="icon-btn" title={t('hubRescan')} onClick={rescan} disabled={scanning}>
          {scanning ? <span className="spinner" /> : <Icon name="refresh" size={13} />}
        </button>
      </div>
      <div className="owner-chips hub-chips">
        <button className={`chip${filter === 'all' ? ' on' : ''}`} onClick={() => setF('all')}>{t('cloneAll')} <span>{entries.length}</span></button>
        <button className={`chip${filter === 'recent' ? ' on' : ''}`} onClick={() => setF('recent')}>{t('hubRecent')} <span>{counts.recent}</span></button>
        <button className={`chip${filter === 'local' ? ' on' : ''}`} onClick={() => setF('local')}>{t('hubLocal')} <span>{counts.local}</span></button>
        {gh.map(({ account, repos }) => (
          <button key={account.id} className={`chip${filter === `gh:${account.githubLogin}` ? ' on' : ''}`} onClick={() => setF(`gh:${account.githubLogin}`)}>
            <span className="identity-dot" style={{ background: account.color }} />@{account.githubLogin} <span>{repos.length}</span>
          </button>
        ))}
      </div>
      <div className="hub-list" ref={listRef}>
        {local === null && <div className="muted pad"><span className="spinner" /> {t('loading')}</div>}
        {local !== null && !shown.length && <div className="muted pad">{t('cloneNoMatch')}</div>}
        {shown.slice(0, 300).map((e, i) => {
          const isOpen = !!e.local && openRepos.includes(e.local.path)
          return (
            <div
              key={e.key}
              className={`hub-row${i === sel ? ' on' : ''}`}
              onMouseEnter={() => setSel(i)}
              onClick={() => activate(e)}
              onContextMenu={(ev) =>
                e.local &&
                ui.menu(ev, [
                  { label: t('openRepo'), onClick: () => onOpen(e.local!.path) },
                  { label: t('m_openInFm'), onClick: () => api.showInFolder(e.local!.path, '.') },
                  { label: t('copyPath'), onClick: () => navigator.clipboard.writeText(e.local!.path) },
                  ...(e.recent !== undefined ? [{ separator: true }, { label: t('removeFromList'), onClick: () => api.removeRecent(e.local!.path).then(() => api.recentRepos().then(setRecent)) }] : [])
                ])
              }
            >
              <Icon name={e.local ? 'repo' : e.remote?.repo.private ? 'lock' : 'cloud'} size={15} />
              <div className="hub-main">
                <div className="hub-name">
                  <b>{e.name}</b>
                  {e.local?.branch && <span className="hub-branch"><Icon name="branch" size={10} />{e.local.branch}</span>}
                  {isOpen && <span className="badge-sm on">{t('hubOpen')}</span>}
                </div>
                <div className="hub-sub">
                  {e.local ? e.local.path.replace(/^\/Users\/[^/]+/, '~') : e.remote?.repo.fullName}
                  {e.local && e.remote && <span className="hub-gh"> · {e.remote.repo.fullName}</span>}
                </div>
              </div>
              <span className="muted small hub-time">
                {e.local?.lastCommit ? relTime(e.local.lastCommit) : e.remote?.repo.pushedAt ? relTime(Date.parse(e.remote.repo.pushedAt) / 1000) : ''}
              </span>
              {!e.local && e.remote && (
                <button className="small-btn primary" disabled={busy === e.key} onClick={(ev) => (ev.stopPropagation(), activate(e))}>
                  {busy === e.key ? t('cloning') : t('clone')}
                </button>
              )}
            </div>
          )
        })}
      </div>
      <div className="hub-foot muted small">
        <span title={roots.join('\n')}>{t('hubScanned', { n: roots.length })}</span>
        <button className="small-btn" onClick={addFolder}>{t('hubAddFolder')}</button>
      </div>
    </div>
  )
}
