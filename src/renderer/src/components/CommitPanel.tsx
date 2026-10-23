import { useEffect, useState } from 'react'
import type { CommitDetail, StatusFile } from '../../../shared/types'
import { api } from '../api'
import { authorHue, fullTime, initials, relTime, shortHash } from '../format'
import { useActions, useRepo } from '../repo'
import { FileList, ListModeToggle } from './FileList'
import { Icon } from './Icon'
import { useMenus } from '../menus'
import { t } from '../i18n'

export const FILE_MIME = 'application/x-gitclient-file'

export function FileRow({ f, active, onClick, actions, onContextMenu, depth, dragFrom, onMetaClick }: { f: StatusFile; active?: boolean; onClick(): void; actions?: React.ReactNode; onContextMenu?: (e: React.MouseEvent) => void; depth?: number; dragFrom?: 'staged' | 'unstaged'; onMetaClick?(meta: StatusFile): void }) {
  const tree = depth !== undefined
  const lock = useRepo().lfs?.locks.find((l) => l.path === f.path)
  const slash = f.path.lastIndexOf('/')
  return (
    <div
      className={`file-row${active ? ' active' : ''}`}
      style={tree ? { paddingLeft: 24 + depth! * 14 } : undefined}
      onClick={onClick}
      onContextMenu={onContextMenu}
      title={f.origPath ? `${f.origPath} → ${f.path}` : f.path}
      draggable={!!dragFrom}
      onDragStart={(e) => dragFrom && e.dataTransfer.setData(FILE_MIME, JSON.stringify({ paths: f.meta ? [f.path, f.meta.path] : [f.path], from: dragFrom }))}
    >
      <span className={`fstate s-${f.state === '?' ? 'N' : f.state}`}>{f.state === '?' ? 'N' : f.state}</span>
      <span className="fname">{f.path.slice(slash + 1)}</span>
      {lock && (
        <span className="lock-badge" title={t('lfsLockedBy', { owner: lock.owner })}>
          <Icon name="lock" size={10} />
          {lock.owner}
        </span>
      )}
      {f.meta && (
        <span className="meta-badge" title={`${f.meta.path} (${f.meta.state})`} onClick={(e) => (e.stopPropagation(), onMetaClick?.(f.meta!))}>
          .meta
        </span>
      )}
      <span className="fdir">{!tree && slash > 0 ? f.path.slice(0, slash) : ''}</span>
      {f.added !== undefined && (
        <span className="fstat">
          {f.added > 0 && <span className="plus">+{f.added}</span>}
          {f.removed! > 0 && <span className="minus">−{f.removed}</span>}
        </span>
      )}
      {actions && <span className="file-actions" onClick={(e) => e.stopPropagation()}>{actions}</span>}
    </div>
  )
}

export function CommitPanel({ hash }: { hash: string }) {
  const { repo, select, diff, openDiff, openFile } = useRepo()
  const menus = useMenus()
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
          <span className="avatar" style={{ background: `hsl(${authorHue(d.author)} 38% 24%)`, color: `hsl(${authorHue(d.author)} 85% 82%)` }}>
            {initials(d.author)}
          </span>
          <div>
            <div><b>{d.author}</b> <span className="muted">{d.email}</span></div>
            <div className="muted small" title={fullTime(d.date)}>
              {relTime(d.date)} · {t('authored', { date: fullTime(d.date) })}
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
        <ListModeToggle files={d.files} />
        <span className="fstat total">
          <span className="plus">+{d.files.reduce((n, f) => n + (f.added ?? 0), 0)}</span>
          <span className="minus">−{d.files.reduce((n, f) => n + (f.removed ?? 0), 0)}</span>
        </span>
        {d.parents.length > 1 && <span className="muted small">{t('vsFirstParent')}</span>}
      </div>
      <FileList
        files={d.files}
        render={(f, o) => (
          <FileRow
            key={f.path}
            depth={o.depth}
            f={f}
            active={isActive(f.path)}
            onClick={() => openDiff({ kind: 'commit', hash: d.hash, parent: d.parents[0], path: f.path })}
            onMetaClick={(m) => openDiff({ kind: 'commit', hash: d.hash, parent: d.parents[0], path: m.path })}
            onContextMenu={(e) => menus.open(e, menus.file(f.path, d.hash, f.state === 'D'))}
          />
        )}
      />
    </div>
  )
}
