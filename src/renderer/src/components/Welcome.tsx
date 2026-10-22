import { useEffect, useState } from 'react'
import { api } from '../api'
import { PromptField, useUi } from '../ui'
import { t } from '../i18n'
import { applyProfileCommands, matchProfile } from '../profiles'
import { CloneGitHub } from './CloneGitHub'
import { applyProfile, useProfiles } from './Profiles'

export function Welcome({ onOpen }: { onOpen: (path: string) => void }) {
  const ui = useUi()
  const [recent, setRecent] = useState<string[]>([])
  const [cloning, setCloning] = useState(false)
  const [profiles] = useProfiles()
  const [ghClone, setGhClone] = useState(false)
  useEffect(() => {
    api.recentRepos().then(setRecent)
  }, [])

  const open = async (): Promise<void> => {
    const p = await api.openRepoDialog()
    if (p) onOpen(p)
  }

  const clone = async (): Promise<void> => {
    const fields: PromptField[] = [{ name: 'url', label: 'URL', placeholder: t('cloneUrlPh') }]
    if (profiles.length)
      fields.push({
        name: 'profile',
        label: t('profileForClone'),
        type: 'select',
        value: 'auto',
        options: [{ value: 'auto', label: 'Auto (remote URL)' }, ...profiles.map((p) => ({ value: p.id, label: `${p.label} — ${p.email}` })), { value: '', label: '—' }]
      })
    const v = await ui.prompt({ title: t('cloneTitle'), fields, okLabel: t('chooseFolder') })
    const url = String(v?.url ?? '').trim()
    if (!url) return
    const dir = await api.pickDirectory()
    if (!dir) return
    const choice = String(v?.profile ?? '')
    const profile = choice === 'auto' ? matchProfile(profiles, url) : profiles.find((p) => p.id === choice) ?? null
    // Credentials must be right for the clone itself, before any local config exists.
    const cfg = profile
      ? applyProfileCommands(profile)
          .filter((a) => !a.includes('--unset-all') && (a[2] === 'credential.username' || a[2] === 'core.sshCommand'))
          .map((a) => `${a[2]}=${a[3]}`)
      : []
    setCloning(true)
    const r = await api.clone(url, dir, cfg)
    setCloning(false)
    if (r.ok && r.path && profile) await applyProfile(r.path, profile)
    if (r.ok && r.path) onOpen(r.path)
    else ui.toast(r.err.trim() || t('cloneFailed'), 'error')
  }

  const init = async (): Promise<void> => {
    const dir = await api.pickDirectory()
    if (!dir) return
    const r = await api.init(dir)
    if (r.ok) onOpen(dir)
    else ui.toast(r.err, 'error')
  }

  return (
    <div className="welcome">
      <div className="welcome-card">
        <div className="logo">
          <svg width="44" height="44" viewBox="0 0 44 44">
            <path d="M12 8v28M12 22c0-8 20-6 20-14" stroke="#18b7d6" strokeWidth="3.5" fill="none" strokeLinecap="round" />
            <circle cx="12" cy="8" r="5" fill="#18b7d6" />
            <circle cx="12" cy="36" r="5" fill="#a24df0" />
            <circle cx="32" cy="8" r="5" fill="#f0417e" />
          </svg>
          <h1>GitClient</h1>
        </div>
        <div className="welcome-actions">
          <button className="primary" onClick={open}>{t('openRepo')}</button>
          <button className="gh-btn" onClick={() => setGhClone(true)}>{t('cloneFromGitHub')}</button>
          <button onClick={clone} disabled={cloning}>{cloning ? t('cloning') : t('clone')}</button>
          <button onClick={init}>{t('initRepo')}</button>
        </div>
        {recent.length > 0 && (
          <div className="recent">
            <h4>{t('recent')}</h4>
            {recent.map((p) => (
              <div key={p} className="recent-item" onClick={() => onOpen(p)}>
                <span className="recent-name">{p.split(/[\\/]/).pop()}</span>
                <span className="recent-path">{p}</span>
                <span
                  className="recent-x"
                  title={t('removeFromList')}
                  onClick={(e) => {
                    e.stopPropagation()
                    api.removeRecent(p).then(() => setRecent(recent.filter((x) => x !== p)))
                  }}
                >
                  ×
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
      {ghClone && <CloneGitHub onOpen={onOpen} onClose={() => setGhClone(false)} />}
    </div>
  )
}
