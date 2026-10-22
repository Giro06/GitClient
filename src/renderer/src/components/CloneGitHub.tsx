import { useEffect, useMemo, useState } from 'react'
import type { Profile, RemoteRepo } from '../../../shared/types'
import { api } from '../api'
import { relTime } from '../format'
import { t } from '../i18n'
import { applyProfileCommands } from '../profiles'
import { getPref, setPref } from '../prefs'
import { useUi } from '../ui'
import { Icon } from './Icon'
import { applyProfile, ProfilesModal, useProfiles } from './Profiles'

const ORG_ACCESS_URL = 'https://github.com/settings/connections/applications/'

/** Pick an account, browse every repo it (and its orgs) can reach, clone with that account's credentials. */
export function CloneGitHub({ onOpen, onClose }: { onOpen(path: string): void; onClose(): void }) {
  const ui = useUi()
  const [profiles, saveProfiles] = useProfiles()
  const accounts = profiles.filter((p) => p.githubLogin)
  const [login, setLogin] = useState<string | null>(() => getPref<string | null>('cloneAccount', null))
  const [data, setData] = useState<{ repos: RemoteRepo[]; orgs: string[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [owner, setOwner] = useState<string>('*')
  const [query, setQuery] = useState('')
  const [dir, setDir] = useState<string | null>(() => getPref<string | null>('cloneDir', null))
  const [cloning, setCloning] = useState<string | null>(null)
  const [signingIn, setSigningIn] = useState(false)
  const [clientId, setClientId] = useState('')

  const account = accounts.find((p) => p.githubLogin === login) ?? accounts[0] ?? null

  useEffect(() => {
    api.getSettings().then((s) => setClientId(s.githubClientId))
  }, [])

  useEffect(() => {
    if (!account?.githubLogin) return
    setPref('cloneAccount', account.githubLogin)
    let live = true
    setData(null)
    setError(null)
    setOwner('*')
    api.github.repos(account.githubLogin).then((r) => {
      if (!live) return
      if (r.ok) setData({ repos: r.repos, orgs: r.orgs })
      else setError(r.error === 'not-signed-in' ? t('cloneNotSignedIn', { login: account.githubLogin! }) : r.error)
    })
    return () => {
      live = false
    }
  }, [account?.githubLogin])

  const owners = useMemo(() => {
    if (!data || !account) return []
    const counts = new Map<string, number>()
    for (const r of data.repos) counts.set(r.owner.toLowerCase(), (counts.get(r.owner.toLowerCase()) ?? 0) + 1)
    const me = account.githubLogin!.toLowerCase()
    const list = [...new Set([me, ...data.orgs, ...counts.keys()])]
    // Orgs we belong to but whose repos the API hid: almost always an OAuth App restriction.
    return list.map((o) => ({ owner: o, count: counts.get(o) ?? 0, restricted: o !== me && data.orgs.includes(o) && !counts.get(o) }))
  }, [data, account])

  const q = query.trim().toLowerCase()
  const shown = useMemo(
    () =>
      (data?.repos ?? []).filter(
        (r) => (owner === '*' || r.owner.toLowerCase() === owner) && (!q || r.fullName.toLowerCase().includes(q) || r.description.toLowerCase().includes(q))
      ),
    [data, owner, q]
  )

  const pickDir = async (): Promise<string | null> => {
    const d = await api.pickDirectory()
    if (d) {
      setDir(d)
      setPref('cloneDir', d)
    }
    return d
  }

  const clone = async (r: RemoteRepo): Promise<void> => {
    if (!account) return
    const target = dir ?? (await pickDir())
    if (!target) return
    const url = account.sshKey ? r.sshUrl : r.cloneUrl
    const cfg = applyProfileCommands(account)
      .filter((a) => !a.includes('--unset-all') && (a[2] === 'credential.username' || a[2] === 'core.sshCommand'))
      .map((a) => `${a[2]}=${a[3]}`)
    setCloning(r.fullName)
    const res = await api.clone(url, target, cfg)
    setCloning(null)
    if (!res.ok || !res.path) return ui.toast(res.err.trim() || t('cloneFailed'), 'error', { detail: res.err })
    await applyProfile(res.path, account)
    ui.toast(res.existed ? t('cloneAlreadyThere', { path: res.path }) : t('cloneDone', { name: r.fullName }), 'success')
    onOpen(res.path)
    onClose()
  }

  const signedIn = async (p: Profile): Promise<void> => {
    setLogin(p.githubLogin ?? null)
  }

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal clone-gh" onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <div className="clone-gh-head">
          <h3>{t('cloneFromGitHub')}</h3>
          <div className="clone-accounts">
            {accounts.map((p) => (
              <button key={p.id} className={`acc-pill${p.id === account?.id ? ' on' : ''}`} onClick={() => setLogin(p.githubLogin!)}>
                <span className="identity-dot" style={{ background: p.color }} />@{p.githubLogin}
              </button>
            ))}
            <button className="acc-pill add" onClick={() => setSigningIn(true)}>
              <Icon name="plus" size={11} /> {t('signInGitHub')}
            </button>
          </div>
        </div>

        {!account ? (
          <div className="clone-empty">{t('cloneNeedAccount')}</div>
        ) : error ? (
          <div className="clone-empty error">{error}</div>
        ) : !data ? (
          <div className="clone-empty"><span className="spinner" /> {t('loading')}</div>
        ) : (
          <>
            <div className="clone-filters">
              <div className="g-search clone-search">
                <Icon name="search" size={12} />
                <input autoFocus placeholder={t('cloneSearchPh')} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && shown[0] && clone(shown[0])} />
              </div>
              <div className="owner-chips">
                <button className={`chip${owner === '*' ? ' on' : ''}`} onClick={() => setOwner('*')}>
                  {t('cloneAll')} <span>{data.repos.length}</span>
                </button>
                {owners.map((o) =>
                  o.restricted ? (
                    <button key={o.owner} className="chip warn" title={t('cloneOrgRestricted', { org: o.owner })} onClick={() => window.open(ORG_ACCESS_URL + clientId)}>
                      <Icon name="warn" size={11} /> {o.owner}
                    </button>
                  ) : (
                    <button key={o.owner} className={`chip${owner === o.owner ? ' on' : ''}`} onClick={() => setOwner(o.owner)}>
                      {o.owner} <span>{o.count}</span>
                    </button>
                  )
                )}
              </div>
            </div>
            <div className="clone-list">
              {shown.length === 0 && <div className="clone-empty">{t('cloneNoMatch')}</div>}
              {shown.map((r) => (
                <div key={r.fullName} className="clone-row" onDoubleClick={() => clone(r)}>
                  <Icon name={r.private ? 'lock' : 'repo'} size={14} />
                  <div className="clone-row-main">
                    <div className="clone-row-name">
                      <span className="muted">{r.owner}/</span>
                      <b>{r.name}</b>
                      {r.fork && <span className="badge-sm">fork</span>}
                      {r.archived && <span className="badge-sm">archived</span>}
                    </div>
                    {r.description && <div className="clone-row-desc">{r.description}</div>}
                  </div>
                  <span className="muted small">{r.pushedAt ? relTime(Date.parse(r.pushedAt) / 1000) : ''}</span>
                  <button className="small-btn primary" disabled={!!cloning} onClick={() => clone(r)}>
                    {cloning === r.fullName ? t('cloning') : t('clone')}
                  </button>
                </div>
              ))}
            </div>
          </>
        )}

        <div className="modal-actions clone-foot">
          <span className="muted small clone-dir" title={dir ?? ''}>
            <Icon name="folder" size={12} /> {dir ?? t('cloneNoDir')}
          </span>
          <button onClick={pickDir}>{t('cloneChangeDir')}</button>
          <button onClick={onClose}>{t('close')}</button>
        </div>
        {signingIn && (
          <ProfilesModal profiles={profiles} onSave={saveProfiles} onClose={() => setSigningIn(false)} autoSignin onSignedIn={(p) => (signedIn(p), setSigningIn(false))} />
        )}
      </div>
    </div>
  )
}
