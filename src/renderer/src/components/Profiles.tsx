import { useEffect, useState } from 'react'
import type { Profile } from '../../../shared/types'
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
  const { repo, snap, refresh } = useRepo()
  const ui = useUi()
  const [profiles, saveProfiles] = useProfiles()
  const [managing, setManaging] = useState(false)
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
      { label: t('profileManage'), onClick: () => setManaging(true) }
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
      {managing && <ProfilesModal profiles={profiles} onSave={saveProfiles} onClose={() => setManaging(false)} />}
    </>
  )
}

const blank = (n: number): Profile => ({ id: Math.random().toString(36).slice(2, 10), label: '', name: '', email: '', match: [], color: PROFILE_COLORS[n % PROFILE_COLORS.length] })

export function ProfilesModal({ profiles, onSave, onClose }: { profiles: Profile[]; onSave(p: Profile[]): Promise<void>; onClose(): void }) {
  const [list, setList] = useState<Profile[]>(profiles.length ? profiles : [blank(0)])
  const [sel, setSel] = useState(0)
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
            <button className="small-btn" onClick={() => (setList([...list, blank(list.length)]), setSel(list.length))}>
              <Icon name="plus" size={11} /> {t('profileAdd')}
            </button>
          </div>
          {p && (
            <div className="profiles-form">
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
