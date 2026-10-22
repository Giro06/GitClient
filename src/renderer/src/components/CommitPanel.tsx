import { useEffect, useState } from 'react'
import type { CommitDetail, StatusFile } from '../../../shared/types'
import { api } from '../api'
import { fullTime, initials, shortHash } from '../format'
import { useActions, useRepo } from '../repo'
import { Icon } from './Icon'
import { useUi } from '../ui'
import { t } from '../i18n'

export function FileRow({ f, active, onClick, actions, onContextMenu }: { f: StatusFile; active?: boolean; onClick(): void; actions?: React.ReactNode; onContextMenu?: (e: React.MouseEvent) => void }) {
  const slash = f.path.lastIndexOf('/')
  return (
    <div className={`file-row${active ? ' active' : ''}`} onClick={onClick} onContextMenu={onContextMenu} title={f.origPath ? `${f.origPath} → ${f.path}` : f.path}>
      <span className={`fstate s-${f.state === '?' ? 'N' : f.state}`}>{f.state === '?' ? 'N' : f.state}</span>
      <span className="fname">{f.path.slice(slash + 1)}</span>
      <span className="fdir">{slash > 0 ? f.path.slice(0, slash) : ''}</span>
      {actions && <span className="file-actions" onClick={(e) => e.stopPropagation()}>{actions}</span>}
    </div>
  )
}

export function CommitPanel({ hash }: { hash: string }) {
  const { repo, select, diff, openDiff, openFile } = useRepo()
  const ui = useUi()
  const a = useActions()
  const [d, setD] = useState<CommitDetail | null>(null)
  useEffect(() => {
    let live = true
    setD(null)
    api.commitDetail(repo, hash).then((x) => live && setD(x))
    return () => {
      live = false
    }
  }, [repo, hash])

  if (!d) return <div className="panel"><div className="muted pad">{t('loading')}</div></div>
  const [subject, ...body] = d.message.split('\n')
  const isActive = (p: string): boolean => diff?.kind === 'commit' && diff.hash === hash && diff.path === p

  return (
    <div className="panel">
      <div className="cp-head">
        <div className="cp-sha" onClick={() => navigator.clipboard.writeText(d.hash)} title={t('copy')}>
          commit: <b>{shortHash(d.hash)}</b>
        </div>
        <h2 className="cp-subject">{subject}</h2>
        {body.join('\n').trim() && <pre className="cp-body">{body.join('\n').trim()}</pre>}
        <div className="cp-author">
          <span className="avatar">{initials(d.author)}</span>
          <div>
            <div><b>{d.author}</b> <span className="muted">{d.email}</span></div>
            <div className="muted small">
              {t('authored', { date: fullTime(d.date) })}
              {d.committer !== d.author ? t('committedBy', { name: d.committer }) : ''}
            </div>
          </div>
        </div>
        <div className="cp-parents">
          {d.parents.length ? t('parent') : t('rootCommit')}
          {d.parents.map((p) => (
            <a key={p} onClick={() => select({ kind: 'commit', hash: p })}>{shortHash(p)}</a>
          ))}
        </div>
        <div className="cp-claude">
          <button className="small-btn claude" onClick={() => a.askClaudeCommit(d.hash)}><Icon name="claude" size={12} /> {t('explain')}</button>
          <button className="small-btn claude" onClick={() => a.reviewClaudeCommit(d.hash)}><Icon name="claude" size={12} /> {t('review')}</button>
        </div>
      </div>
      <div className="panel-section-title">
        {t('filesChanged', { n: d.files.length })}
        {d.parents.length > 1 && <span className="muted small">{t('vsFirstParent')}</span>}
      </div>
      <div className="file-list">
        {d.files.map((f) => (
          <FileRow
            key={f.path}
            f={f}
            active={isActive(f.path)}
            onClick={() => openDiff({ kind: 'commit', hash: d.hash, parent: d.parents[0], path: f.path })}
            onContextMenu={(e) =>
              ui.menu(e, [
                { label: t('fileHistory'), onClick: () => openFile(f.path, 'history') },
                { label: t('blameHere'), disabled: f.state === 'D', onClick: () => openFile(f.path, 'blame', d.hash) },
                { label: t('copyPath'), onClick: () => navigator.clipboard.writeText(f.path) }
              ])
            }
          />
        ))}
      </div>
    </div>
  )
}
