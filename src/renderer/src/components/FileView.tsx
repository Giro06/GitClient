import { useEffect, useMemo, useState } from 'react'
import type { BlameLine, FileHistoryEntry } from '../../../shared/types'
import { api } from '../api'
import { sendToClaude } from '../bridge'
import { fullTime, initials, relTime, shortHash } from '../format'
import { t } from '../i18n'
import { useRepo } from '../repo'
import { DiffView } from './DiffView'
import { Icon } from './Icon'

const hue = (s: string): number => {
  let h = 0
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return h % 360
}

/** File history (commits touching the file, each with its diff) and blame, side by side in one view. */
export function FileView() {
  const { repo, fileView, openFile, select } = useRepo()
  const { path, tab, rev } = fileView!
  const [history, setHistory] = useState<FileHistoryEntry[] | null>(null)
  const [picked, setPicked] = useState<FileHistoryEntry | null>(null)
  const [lines, setLines] = useState<BlameLine[] | null>(null)

  useEffect(() => {
    let live = true
    api.fileHistory(repo, path).then((h) => {
      if (!live) return
      setHistory(h)
      setPicked(h[0] ?? null)
    })
    return () => {
      live = false
    }
  }, [repo, path])

  useEffect(() => {
    if (tab !== 'blame') return
    let live = true
    setLines(null)
    api.blame(repo, path, rev).then((b) => live && setLines(b))
    return () => {
      live = false
    }
  }, [repo, path, tab, rev])

  // Age heat for blame: newest commit = full color, oldest = faint.
  const ageRange = useMemo(() => {
    if (!lines?.length) return [0, 1]
    const ds = lines.map((l) => l.date).filter(Boolean)
    return [Math.min(...ds), Math.max(...ds)]
  }, [lines])

  return (
    <div className="file-view">
      <div className="diff-head">
        <span className="diff-kind">{t('file')}</span>
        <span className="diff-path">{path}</span>
        <div className="seg-tabs">
          <button className={tab === 'history' ? 'on' : ''} onClick={() => openFile(path, 'history')}>
            {t('history')} {history ? <span className="muted">{history.length}</span> : null}
          </button>
          <button className={tab === 'blame' ? 'on' : ''} onClick={() => openFile(path, 'blame', rev)}>
            {t('blame')}
            {rev ? <span className="muted"> @ {shortHash(rev)}</span> : null}
          </button>
        </div>
        <button className="icon-btn" title={t('closeEsc')} onClick={() => openFile(null)}>
          <Icon name="close" size={14} />
        </button>
      </div>

      {tab === 'history' ? (
        <div className="fh">
          <div className="fh-list">
            {!history && <div className="muted pad">{t('loading')}</div>}
            {history?.map((h) => (
              <div key={h.hash} className={`fh-item${picked?.hash === h.hash ? ' on' : ''}`} onClick={() => setPicked(h)} onDoubleClick={() => select({ kind: 'commit', hash: h.hash })}>
                <span className="avatar sm" style={{ background: `hsl(${hue(h.author)} 38% 24%)`, color: `hsl(${hue(h.author)} 85% 82%)` }}>{initials(h.author)}</span>
                <div className="fh-main">
                  <div className="fh-subject">{h.subject}</div>
                  <div className="muted small">
                    {h.author} · {relTime(h.date)} · {shortHash(h.hash)}
                    {h.path !== path && <span className="fh-rename"> · {h.path}</span>}
                  </div>
                </div>
                <span className={`fstate s-${h.state}`}>{h.state}</span>
              </div>
            ))}
          </div>
          <div className="fh-diff">
            {picked && (
              <>
                <div className="fh-actions">
                  <button className="small-btn" onClick={() => select({ kind: 'commit', hash: picked.hash })}>{t('gotoCommit')}</button>
                  <button className="small-btn" onClick={() => openFile(path, 'blame', picked.hash)}>{t('blameHere')}</button>
                </div>
                <DiffView key={picked.hash} embedded source={{ kind: 'commit', hash: picked.hash, parent: picked.parents[0], path: picked.path }} />
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="blame">
          {!lines && <div className="muted pad">{t('loading')}</div>}
          {lines && (
            <table className="blame-table">
              <tbody>
                {lines.map((l, i) => {
                  const first = i === 0 || lines[i - 1].hash !== l.hash
                  const age = ageRange[1] === ageRange[0] ? 1 : (l.date - ageRange[0]) / (ageRange[1] - ageRange[0])
                  const uncommitted = /^0+$/.test(l.hash)
                  return (
                    <tr key={i} className={`bl${first ? ' first' : ''}`}>
                      <td className="bl-gutter" style={{ ['--age' as string]: (0.15 + 0.85 * age).toFixed(2) }} title={uncommitted ? '' : `${l.summary}\n${l.author} · ${fullTime(l.date)} · ${shortHash(l.hash)}`}>
                        {first &&
                          (uncommitted ? (
                            <span className="muted small">{t('notCommitted')}</span>
                          ) : (
                            <span className="bl-info" onClick={() => select({ kind: 'commit', hash: l.hash })}>
                              <span className="avatar xs" style={{ background: `hsl(${hue(l.author)} 38% 24%)`, color: `hsl(${hue(l.author)} 85% 82%)` }}>{initials(l.author)}</span>
                              <span className="bl-summary">{l.summary}</span>
                              <span className="bl-date">{relTime(l.date)}</span>
                              <button
                                className="bl-claude"
                                title={t('blameWhy')}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  let end = i
                                  while (end + 1 < lines.length && lines[end + 1].hash === l.hash) end++
                                  sendToClaude(
                                    `Why do lines ${l.line}-${lines[end].line} of ${path} look like this? Use \`git log -L ${l.line},${lines[end].line}:${path}\` and \`git show ${l.hash}\`. Summarize the intent and history briefly.`
                                  )
                                }}
                              >
                                <Icon name="claude" size={11} />
                              </button>
                            </span>
                          ))}
                      </td>
                      <td className="ln">{l.line}</td>
                      <td className="code">{l.text || ' '}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  )
}
