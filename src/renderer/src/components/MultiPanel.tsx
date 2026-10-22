import { useEffect, useState } from 'react'
import type { StatusFile } from '../../../shared/types'
import { api } from '../api'
import { t } from '../i18n'
import { useMenus } from '../menus'
import { useRepo } from '../repo'
import { FileRow } from './CommitPanel'

/** Several commits selected: the combined diff from before the oldest to the newest (GitKraken). */
export function MultiPanel({ hashes }: { hashes: string[] }) {
  const { repo, diff, openDiff } = useRepo()
  const menus = useMenus()
  const [files, setFiles] = useState<StatusFile[] | null>(null)
  const newest = hashes[0]
  const oldest = hashes[hashes.length - 1]
  const [from, setFrom] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    ;(async () => {
      const p = await api.git(repo, ['rev-parse', '-q', '--verify', `${oldest}^`])
      // root commit: diff against the empty tree
      const base = p.ok ? p.out.trim() : (await api.git(repo, ['hash-object', '-t', 'tree', '--stdin'], '')).out.trim()
      const f = await api.changedFiles(repo, base, newest)
      if (live) {
        setFrom(base)
        setFiles(f)
      }
    })()
    return () => {
      live = false
    }
  }, [repo, newest, oldest])

  return (
    <div className="panel">
      <div className="cp-head">
        <h2 className="cp-subject">{t('nCommitsSelected', { n: hashes.length })}</h2>
        <div className="muted small">{t('multiHint')}</div>
      </div>
      <div className="panel-section-title">{files ? t('filesChanged', { n: files.length }) : t('loading')}</div>
      <div className="file-list">
        {from &&
          files?.map((f) => (
            <FileRow
              key={f.path}
              f={f}
              active={diff?.kind === 'range' && diff.path === f.path}
              onClick={() => openDiff({ kind: 'range', from, to: newest, path: f.path })}
              onContextMenu={(e) => menus.open(e, menus.file(f.path, newest, f.state === 'D'))}
            />
          ))}
      </div>
    </div>
  )
}

/** "Compare commit against working directory". */
export function ComparePanel({ hash }: { hash: string }) {
  const { repo, diff, openDiff, snap } = useRepo()
  const menus = useMenus()
  const [files, setFiles] = useState<StatusFile[] | null>(null)
  useEffect(() => {
    api.changedFiles(repo, hash, null).then(setFiles)
  }, [repo, hash, snap])
  return (
    <div className="panel">
      <div className="cp-head">
        <h2 className="cp-subject">{t('compareTitle', { sha: hash.slice(0, 7) })}</h2>
      </div>
      <div className="panel-section-title">{files ? t('filesChanged', { n: files.length }) : t('loading')}</div>
      <div className="file-list">
        {files?.map((f) => (
          <FileRow
            key={f.path}
            f={f}
            active={diff?.kind === 'worktree' && diff.path === f.path}
            onClick={() => openDiff({ kind: 'worktree', hash, path: f.path })}
            onContextMenu={(e) => menus.open(e, menus.file(f.path, hash, f.state === 'D'))}
          />
        ))}
      </div>
    </div>
  )
}
