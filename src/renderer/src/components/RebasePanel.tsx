import { useEffect, useState } from 'react'
import type { Commit, RebaseAction } from '../../../shared/types'
import { api } from '../api'
import { initials, relTime, shortHash } from '../format'
import { t } from '../i18n'
import { useActions, useRepo } from '../repo'
import { Icon } from './Icon'

interface Row {
  c: Commit
  action: RebaseAction
  message: string
}

const ACTIONS: RebaseAction[] = ['pick', 'reword', 'squash', 'fixup', 'drop']

/** GitKraken's interactive rebase panel: newest on top, pick / reword / squash / fixup / drop, reorder, start. */
export function RebasePanel() {
  const { repo, rebasePlan, openRebase } = useRepo()
  const a = useActions()
  const { onto, branch } = rebasePlan!
  const [rows, setRows] = useState<Row[] | null>(null)
  const [base, setBase] = useState<string | null>(null)

  useEffect(() => {
    ;(async () => {
      const mb = (await api.git(repo, ['merge-base', onto, branch])).out.trim()
      const ontoHash = (await api.git(repo, ['rev-parse', onto])).out.trim()
      // Rebasing onto an ancestor (children of a commit) replays from there; onto another branch, from the merge base.
      const from = mb === ontoHash ? ontoHash : mb
      const list = await api.rebaseTodo(repo, from, branch)
      setBase(ontoHash)
      setRows(list.reverse().map((c) => ({ c, action: 'pick', message: c.subject })))
    })()
  }, [repo, onto, branch])

  const set = (i: number, patch: Partial<Row>): void => setRows((rs) => rs!.map((r, k) => (k === i ? { ...r, ...patch } : r)))
  const move = (i: number, d: -1 | 1): void =>
    setRows((rs) => {
      const list = [...rs!]
      const j = i + d
      if (j < 0 || j >= list.length) return list
      ;[list[i], list[j]] = [list[j], list[i]]
      return list
    })

  const start = async (): Promise<void> => {
    if (!rows || !base) return
    // panel shows newest first; git wants oldest first
    const steps = [...rows].reverse().map((r) => ({ action: r.action, hash: r.c.hash, message: r.action === 'reword' ? r.message : undefined }))
    if (steps[0]?.action === 'squash' || steps[0]?.action === 'fixup') steps[0].action = 'pick'
    const res = await a.withRebase(t('irebaseTitle'), base, steps)
    if (res.ok) openRebase(null)
  }

  return (
    <div className="irb">
      <div className="diff-head">
        <span className="diff-kind k-rebase">REBASE</span>
        <span className="diff-path">{t('irebaseHeader', { branch, onto })}</span>
        <div className="diff-actions">
          <button className="small-btn" onClick={() => openRebase(null)}>{t('cancel')}</button>
          <button className="small-btn primary" disabled={!rows?.length} onClick={start}>{t('startRebase')}</button>
        </div>
      </div>
      <div className="irb-body">
        {!rows && <div className="muted pad">{t('loading')}</div>}
        {rows?.length === 0 && <div className="muted pad">{t('irebaseEmpty')}</div>}
        {rows?.map((r, i) => (
          <div key={r.c.hash} className={`irb-row a-${r.action}`}>
            <div className="irb-move">
              <button className="icon-btn" title={t('moveUp')} disabled={i === 0} onClick={() => move(i, -1)}>▲</button>
              <button className="icon-btn" title={t('moveDown')} disabled={i === rows.length - 1} onClick={() => move(i, 1)}>▼</button>
            </div>
            <select value={r.action} onChange={(e) => set(i, { action: e.target.value as RebaseAction })}>
              {ACTIONS.map((x) => (
                <option key={x} value={x}>{x}</option>
              ))}
            </select>
            <span className="avatar xs">{initials(r.c.author)}</span>
            {r.action === 'reword' ? (
              <input className="irb-msg" value={r.message} onChange={(e) => set(i, { message: e.target.value })} />
            ) : (
              <span className="irb-subject">{r.c.subject}</span>
            )}
            <span className="muted small">{relTime(r.c.date)}</span>
            <span className="g-sha">{shortHash(r.c.hash)}</span>
          </div>
        ))}
        <div className="irb-onto">
          <Icon name="branch" size={12} /> {t('irebaseOnto', { onto })}
        </div>
        <div className="muted small pad">{t('irebaseHelp')}</div>
      </div>
    </div>
  )
}
