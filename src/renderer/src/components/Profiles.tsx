import { useEffect, useState } from 'react'
import type { DeviceLogin, GitHubAccount, Profile } from '../../../shared/types'
import { api } from '../api'
import { t } from '../i18n'
import { applyProfileCommands, currentProfile, matchProfile, PROFILE_COLORS } from '../profiles'
import { useRepo } from '../repo'
import { useUi } from '../ui'
import { Icon } from './Icon'

// Profiles are shared by every tab; a window event keeps them in sync.
export function useProfiles(): [Profile[], (p: Profile[]) => Promise<void>] {
  const [list, setList] = useState<Profile[]>([])
  useEffect(() => {
    api.loadProfiles().then(setList)
    const h = (): void => void api.loadProfiles().then(setList)
    window.addEventListener('profiles-changed', h)
    return () => window.removeEventListener('profiles-changed', h)
  }, [])
  const save = async (p: Profile[]): Promise<void> => {
    await api.saveProfiles(p)
    setList(p)
    window.dispatchEvent(new Event('profiles-changed'))
  }
  return [list, save]
}

export async function applyProfile(repo: string, p: Profile): Promise<boolean> {
  for (const args of applyProfileCommands(p)) {
    const r = await api.git(repo, args)
    // --unset-all exits 5 when the key is absent; that's fine.
    if (!r.ok && !args.includes('--unset-all')) return false
  }
  return true
}

/** Toolbar chip: which account this repo commits/pushes as, with one-click switching. */
export function IdentityChip() {
  const { repo, snap, refresh, active } = useRepo()
  const ui = useUi()
  const [profiles, saveProfiles] = useProfiles()
  const [managing, setManaging] = useState<{ signin: boolean } | null>(null)

  // Error toasts ("sign in with GitHub") open this tab's accounts dialog.
  useEffect(() => {
    if (!active) return
    const h = (e: Event): void => setManaging({ signin: !!(e as CustomEvent<{ signin?: boolean }>).detail?.signin })
    window.addEventListener('open-accounts', h)
    return () => window.removeEventListener('open-accounts', h)
  }, [active])
  const id = snap.identity
  const cur = currentProfile(profiles, id)
  const suggested = !id.profile ? matchProfile(profiles, id.remoteUrl) : null
  const mismatch = suggested && suggested.id !== cur?.id ? suggested : null

  const apply = async (p: Profile): Promise<void> => {
    if (await applyProfile(repo, p)) ui.toast(t('profileApplied', { label: p.label, email: p.email }), 'success')
    else ui.toast(t('profileApplyFailed'), 'error')
    await refresh()
  }

  const open = (e: React.MouseEvent): void => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    ui.menu({ clientX: r.left, clientY: r.bottom + 4 }, [
      { label: `${id.name || '—'} <${id.email || '—'}>`, disabled: true },
      { separator: true },
      ...(mismatch ? [{ label: t('profileSuggested', { label: mismatch.label }), onClick: () => apply(mismatch) }, { separator: true }] : []),
      ...profiles.map((p) => ({ label: `${p.id === cur?.id ? '✓ ' : '   '}${p.label}`, hint: p.email, onClick: () => apply(p) })),
      ...(profiles.length ? [{ separator: true }] : []),
      { label: t('signInGitHub'), onClick: () => setManaging({ signin: true }) },
      { label: t('profileManage'), onClick: () => setManaging({ signin: false }) }
    ])
  }

  return (
    <>
      <button className={`identity-chip${mismatch ? ' warn' : ''}`} onClick={open} title={id.email}>
        <span className="identity-dot" style={{ background: cur?.color ?? 'var(--fg3)' }} />
        <span>{cur?.label ?? (id.email || t('profileNone'))}</span>
        {mismatch && <Icon name="warn" size={12} />}
        <Icon name="chevron" size={9} />
      </button>
      {managing && (
        <ProfilesModal profiles={profiles} onSave={saveProfiles} onClose={() => setManaging(null)} autoSignin={managing.signin} onSignedIn={apply} />
      )}
    </>
  )
}

const blank = (n: number): Profile => ({ id: Math.random().toString(36).slice(2, 10), label: '', name: '', email: '', match: [], color: PROFILE_COLORS[n % PROFILE_COLORS.length] })

interface ModalProps {
  profiles: Profile[]
  onSave(p: Profile[]): Promise<void>
  onClose(): void
  autoSignin?: boolean
  /** Called with the profile created/updated by a GitHub sign-in (e.g. to apply it to the open repo). */
  onSignedIn?(p: Profile): void
}

export function ProfilesModal({ profiles, onSave, onClose, autoSignin, onSignedIn }: ModalProps) {
  const ui = useUi()
  const [list, setList] = useState<Profile[]>(profiles.length ? profiles : autoSignin ? [] : [blank(0)])
  const [sel, setSel] = useState(0)
  const [signingIn, setSigningIn] = useState(!!autoSignin)

  const signedIn = async (acc: GitHubAccount): Promise<void> => {
    setSigningIn(false)
    const i = list.findIndex((x) => x.githubLogin === acc.login || x.username === acc.login)
    const base = i >= 0 ? list[i] : { ...blank(list.length), label: acc.login, match: [`github.com/${acc.login}`] }
    // Remotes under the account or any of its orgs should suggest this profile.
    const match = [...new Set([...base.match, `github.com/${acc.login}`, ...acc.orgs.map((o) => `github.com/${o}`)])]
    const prof: Profile = { ...base, match, name: base.name || acc.name, email: base.email || acc.email, username: acc.login, githubLogin: acc.login }
    const next = i >= 0 ? list.map((x, k) => (k === i ? prof : x)) : [...list.filter((x) => x.label || x.email), prof]
    setList(next)
    setSel(next.indexOf(prof))
    await onSave(next) // the credential is already stored; keep the profile even if the dialog is cancelled
    ui.toast(t('signedInAs', { login: acc.login }), 'success')
    onSignedIn?.(prof)
  }

  const signOut = async (): Promise<void> => {
    if (!p?.githubLogin) return
    await api.github.logout(p.githubLogin)
    set({ githubLogin: undefined })
    ui.toast(t('signedOut', { login: p.githubLogin }), 'success')
  }
  const p = list[sel]
  const set = (patch: Partial<Profile>): void => setList((l) => l.map((x, i) => (i === sel ? { ...x, ...patch } : x)))
  const valid = list.every((x) => x.label.trim() && x.name.trim() && x.email.includes('@'))

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal profiles-modal" onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <h3>{t('profileManage')}</h3>
        <p className="modal-msg small">{t('profileHelp')}</p>
        <div className="profiles-body">
          <div className="profiles-list">
            {list.map((x, i) => (
              <div key={x.id} className={`profiles-item${i === sel ? ' on' : ''}`} onClick={() => setSel(i)}>
                <span className="identity-dot" style={{ background: x.color }} />
                <span className="sb-label">{x.label || t('profileUnnamed')}</span>
              </div>
            ))}
            <button className="small-btn gh-btn" onClick={() => setSigningIn(true)}>
              <GitHubMark /> {t('signInGitHub')}
            </button>
            <button className="small-btn" onClick={() => (setList([...list, blank(list.length)]), setSel(list.length))}>
              <Icon name="plus" size={11} /> {t('profileAdd')}
            </button>
          </div>
          {p && (
            <div className="profiles-form">
              {p.githubLogin && (
                <div className="gh-badge">
                  <GitHubMark /> {t('signedInAs', { login: p.githubLogin })}
                  <button className="small-btn danger-ghost" onClick={signOut}>{t('signOut')}</button>
                </div>
              )}
              <label className="field"><span>{t('profileLabel')}</span><input value={p.label} placeholder={t('profileLabelPh')} onChange={(e) => set({ label: e.target.value })} /></label>
              <label className="field"><span>{t('profileName')}</span><input value={p.name} onChange={(e) => set({ name: e.target.value })} /></label>
              <label className="field"><span>{t('profileEmail')}</span><input value={p.email} onChange={(e) => set({ email: e.target.value })} /></label>
              <label className="field"><span>{t('profileUsername')}</span><input value={p.username ?? ''} placeholder="github-username" onChange={(e) => set({ username: e.target.value || undefined })} /></label>
              <label className="field">
                <span>{t('profileSshKey')}</span>
                <div className="row">
                  <input value={p.sshKey ?? ''} placeholder="~/.ssh/id_ed25519_work" onChange={(e) => set({ sshKey: e.target.value || undefined })} />
                  <button type="button" onClick={async () => { const f = await api.pickFile(); if (f) set({ sshKey: f }) }}>…</button>
                </div>
              </label>
              <label className="field">
                <span>{t('profileMatch')}</span>
                <input value={p.match.join(', ')} placeholder="github.com/my-company" onChange={(e) => set({ match: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })} />
              </label>
              <div className="profiles-colors">
                {PROFILE_COLORS.map((c) => (
                  <span key={c} className={`identity-dot big${p.color === c ? ' on' : ''}`} style={{ background: c }} onClick={() => set({ color: c })} />
                ))}
                <button
                  className="small-btn danger-ghost"
                  style={{ marginLeft: 'auto' }}
                  onClick={() => {
                    setList(list.filter((_, i) => i !== sel))
                    setSel(Math.max(0, sel - 1))
                  }}
                >
                  {t('delete')}
                </button>
              </div>
            </div>
          )}
        </div>
        {signingIn && <GitHubLogin onDone={signedIn} onClose={() => setSigningIn(false)} />}
        <div className="modal-actions">
          <button onClick={onClose}>{t('cancel')}</button>
          <button
            className="primary"
            disabled={!valid}
            onClick={async () => {
              await onSave(list)
              onClose()
            }}
          >
            {t('save')}
          </button>
        </div>
      </div>
    </div>
  )
}

function GitHubMark() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38v-1.33c-2.23.48-2.7-1.07-2.7-1.07-.36-.92-.89-1.17-.89-1.17-.73-.5.06-.49.06-.49.8.06 1.23.83 1.23.83.72 1.22 1.87.87 2.33.66.07-.52.28-.87.5-1.07-1.78-.2-3.65-.89-3.65-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
    </svg>
  )
}

/** Device flow: show the code, open github.com/login/device, wait for approval. */
function GitHubLogin({ onDone, onClose }: { onDone(a: GitHubAccount): void; onClose(): void }) {
  const [state, setState] = useState<{ kind: 'starting' } | { kind: 'code'; login: DeviceLogin } | { kind: 'needClientId' } | { kind: 'error'; msg: string }>({ kind: 'starting' })
  const [clientId, setClientId] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let live = true
    setState({ kind: 'starting' })
    api.github.start().then(async (r) => {
      if (!live) return
      if (!r.ok) return setState(r.error === 'no-client-id' ? { kind: 'needClientId' } : { kind: 'error', msg: r.error })
      setState({ kind: 'code', login: r.login })
      navigator.clipboard.writeText(r.login.userCode).catch(() => {})
      const w = await api.github.wait(r.login.deviceCode)
      if (!live) return
      if (w.ok) onDone(w.account)
      else if (w.error !== 'cancelled') setState({ kind: 'error', msg: w.error })
    })
    return () => {
      live = false
      api.github.cancel()
    }
  }, [attempt]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <h3>{t('signInGitHub')}</h3>
        {state.kind === 'starting' && <div className="gh-wait"><span className="spinner" /> {t('loading')}</div>}
        {state.kind === 'code' && (
          <div className="gh-login">
            <p className="modal-msg">{t('ghEnterCode')}</p>
            <div className="gh-code" title={t('copy')} onClick={() => navigator.clipboard.writeText(state.login.userCode)}>{state.login.userCode}</div>
            <button className="gh-btn" onClick={() => window.open(state.login.verificationUri)}><GitHubMark /> {t('ghOpenAgain')}</button>
            <div className="gh-wait"><span className="spinner" /> {t('ghWaiting')}</div>
          </div>
        )}
        {state.kind === 'needClientId' && (
          <>
            <p className="modal-msg small">{t('ghNeedClientId')}</p>
            <label className="field">
              <span>GitHub OAuth Client ID</span>
              <input value={clientId} placeholder="Ov23li..." onChange={(e) => setClientId(e.target.value.trim())} />
            </label>
            <a className="small" href="https://github.com/settings/applications/new" target="_blank" rel="noreferrer">github.com/settings/applications/new</a>
          </>
        )}
        {state.kind === 'error' && <p className="modal-msg" style={{ color: 'var(--red)' }}>{state.msg}</p>}
        <div className="modal-actions">
          <button onClick={onClose}>{t('cancel')}</button>
          {state.kind === 'needClientId' && (
            <button className="primary" disabled={!clientId} onClick={async () => { await api.setSettings({ githubClientId: clientId }); setAttempt((n) => n + 1) }}>
              {t('save')}
            </button>
          )}
          {state.kind === 'error' && <button className="primary" onClick={() => setAttempt((n) => n + 1)}>{t('retry')}</button>}
        </div>
      </div>
    </div>
  )
}
