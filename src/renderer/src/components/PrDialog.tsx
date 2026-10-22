import { useEffect, useState } from 'react'
import { api } from '../api'
import { t } from '../i18n'
import { useActions, useRepo } from '../repo'
import { useUi } from '../ui'
import { Icon } from './Icon'

/** GitKraken's "Start a pull request", plus a description Claude writes from the branch's commits. */
export function PrDialog({ branch, onClose }: { branch: string; onClose(): void }) {
  const { repo, snap, reloadPrs } = useRepo()
  const a = useActions()
  const ui = useUi()
  const remoteBranches = [...new Set(snap.refs.filter((r) => r.kind === 'remote').map((r) => r.name.split('/').slice(1).join('/')))].filter((b) => b !== branch && b !== 'HEAD')
  const [base, setBase] = useState(a.trunk && remoteBranches.includes(a.trunk) ? a.trunk : remoteBranches[0] ?? 'main')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [draft, setDraft] = useState(false)
  const [writing, setWriting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [commits, setCommits] = useState<string[]>([])

  useEffect(() => {
    // default title: the single commit's subject, or the branch name made readable
    api.git(repo, ['log', '--format=%s', `origin/${base}..${branch}`]).then((r) => {
      const list = r.out.split('\n').filter(Boolean)
      setCommits(list)
      setTitle((cur) => cur || (list.length === 1 ? list[0] : branch.replace(/^[^/]+\//, '').replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase())))
    })
  }, [repo, base, branch])

  const writeWithClaude = async (): Promise<void> => {
    setWriting(true)
    const log = (await api.git(repo, ['log', '--format=- %s%n%b', `origin/${base}..${branch}`])).out
    const stat = (await api.git(repo, ['diff', '--stat', `origin/${base}...${branch}`])).out
    const r = await api.claudeRun(
      repo,
      'Write a GitHub pull request description for the branch below, from its commits and diffstat. Markdown: a short summary paragraph, then a "## Changes" bullet list, then "## Testing" if relevant. Output only the description.',
      `Branch: ${branch} -> ${base}\n\nCommits:\n${log}\n\nDiffstat:\n${stat}`
    )
    setWriting(false)
    if (r.ok) setBody(r.out.replace(/^```\w*\n?|\n?```$/g, '').trim())
    else ui.toast(r.err.trim() || t('claudeFailed'), 'error')
  }

  const create = async (): Promise<void> => {
    setBusy(true)
    // GitHub needs the branch on the remote first
    const ref = snap.refs.find((r) => r.kind === 'head' && r.name === branch)
    if (ref && (!ref.upstream || ref.ahead)) {
      const res = await api.git(repo, ['push', '-u', 'origin', branch])
      if (!res.ok) {
        setBusy(false)
        return ui.toast(res.err.trim(), 'error')
      }
    }
    const res = await api.github.createPull(repo, { title: title.trim(), body, head: branch, base, draft })
    setBusy(false)
    if (!res.ok) return ui.toast(t('prCreateFailed', { err: res.error }), 'error')
    ui.toast(t('prCreated', { n: res.number }), 'success', { actions: [{ label: t('prOpenOnGitHub'), onClick: () => window.open(res.url) }] })
    reloadPrs()
    onClose()
  }

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal pr-dialog" onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <h3>{t('prTitle')}</h3>
        <div className="pr-route">
          <span className="pill" style={{ ['--c' as string]: 'var(--accent2)' }}><span className="pill-label">{branch}</span></span>
          <span className="muted">→</span>
          <select value={base} onChange={(e) => setBase(e.target.value)} aria-label={t('prBase')}>
            {remoteBranches.map((b) => (
              <option key={b} value={b}>{b}</option>
            ))}
          </select>
          <span className="muted small">{t('prCommits', { n: commits.length })}</span>
        </div>
        <label className="field">
          <span>{t('prFieldTitle')}</span>
          <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <div className="field">
          <span className="pr-body-label">
            <label htmlFor="pr-body">{t('prFieldBody')}</label>
            <button type="button" className="small-btn claude" disabled={writing} onClick={writeWithClaude}>
              <Icon name="claude" size={11} /> {writing ? t('writing') : t('prWriteWithClaude')}
            </button>
          </span>
          <textarea id="pr-body" rows={9} value={body} onChange={(e) => setBody(e.target.value)} />
        </div>
        <label className="field checkbox">
          <input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} />
          <span>{t('prDraft')}</span>
        </label>
        <div className="modal-actions">
          <button onClick={onClose}>{t('cancel')}</button>
          <button className="primary" disabled={!title.trim() || busy} onClick={create}>{busy ? t('loading') : t('prCreate')}</button>
        </div>
      </div>
    </div>
  )
}
