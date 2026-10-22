import { useCallback, useEffect, useMemo, useState } from 'react'
import type { DiffSource } from '../../../shared/types'
import { api } from '../api'
import { sendToClaude } from '../bridge'
import { buildPatch, parseDiff } from '../diff'
import { shortHash } from '../format'
import { useRepo } from '../repo'
import { useUi } from '../ui'
import { Icon } from './Icon'
import { t } from '../i18n'

export function DiffView({ source, embedded }: { source?: DiffSource; embedded?: boolean } = {}) {
  const ctx = useRepo()
  const { repo, openDiff, refresh, snap, discard, openFile } = ctx
  const src = source ?? ctx.diff
  const ui = useUi()
  const [text, setText] = useState<string | null>(null)
  // Selected lines per hunk, for partial staging.
  const [sel, setSel] = useState<{ hunk: number; lines: Set<number>; anchor: number } | null>(null)

  const load = useCallback(async () => {
    if (!src) return
    setText(await api.diff(repo, src))
  }, [repo, src])

  // Reload when the repo changes (stage/unstage elsewhere, external edits).
  useEffect(() => {
    load()
  }, [load, snap])

  const fd = useMemo(() => (text === null ? null : parseDiff(text)), [text])
  if (!src) return null

  const editable = src.kind !== 'commit' && !(src.kind === 'unstaged' && src.untracked)
  const fileName = src.path

  const apply = async (hunk: number, lines: Set<number> | null, action: 'stage' | 'unstage' | 'discard'): Promise<void> => {
    if (!fd) return
    if (action === 'discard' && !(await ui.confirm(lines ? t('discardLinesQ') : t('discardHunkQ'), t('undoHint'), true))) return
    const forward = action === 'stage'
    const patch = buildPatch(fd, hunk, lines, forward)
    const doApply = async (): Promise<void> => {
      const r = await api.applyPatch(repo, patch, { cached: action !== 'discard', reverse: !forward })
      if (!r.ok) ui.toast(t('patchFailed', { err: r.err.trim() }), 'error')
    }
    if (action === 'discard') await discard(`Discard hunk in ${src!.path}`, [], doApply)
    else await doApply()
    setSel(null)
    await refresh()
  }

  const clickLine = (hunk: number, i: number, e: React.MouseEvent): void => {
    if (!editable) return
    const kind = fd!.hunks[hunk].lines[i].kind
    if (kind !== 'add' && kind !== 'del') return
    setSel((cur) => {
      if (e.shiftKey && cur && cur.hunk === hunk) {
        const lines = new Set(cur.lines)
        const [a, b] = [Math.min(cur.anchor, i), Math.max(cur.anchor, i)]
        for (let k = a; k <= b; k++) {
          const kk = fd!.hunks[hunk].lines[k].kind
          if (kk === 'add' || kk === 'del') lines.add(k)
        }
        return { hunk, lines, anchor: cur.anchor }
      }
      if ((e.metaKey || e.ctrlKey) && cur && cur.hunk === hunk) {
        const lines = new Set(cur.lines)
        if (lines.has(i)) lines.delete(i)
        else lines.add(i)
        return { hunk, lines, anchor: i }
      }
      if (cur && cur.hunk === hunk && cur.lines.size === 1 && cur.lines.has(i)) return null
      return { hunk, lines: new Set([i]), anchor: i }
    })
  }

  const fileAction = async (): Promise<void> => {
    if (src.kind === 'unstaged') await api.git(repo, ['add', '-A', '--', src.path])
    else if (src.kind === 'staged') await api.git(repo, snap.status.head ? ['restore', '--staged', '--', src.path] : ['rm', '--cached', '-q', '--', src.path])
    await refresh()
    openDiff(null)
  }

  const title =
    src.kind === 'commit' ? `${shortHash(src.hash)}` : src.kind === 'staged' ? 'Staged' : src.untracked ? t('newFile') : 'Unstaged'

  return (
    <div className="diff">
      <div className="diff-head">
        <span className={`diff-kind k-${src.kind}`}>{title}</span>
        <span className="diff-path">{fileName}</span>
        <div className="diff-actions">
          <button
            className="small-btn claude"
            onClick={() =>
              sendToClaude(
                src.kind === 'commit'
                  ? `Explain the change to ${src.path} in commit ${src.hash} (\`git show ${src.hash} -- ${src.path}\`).`
                  : `Review my ${src.kind} changes in ${src.path} (\`git diff ${src.kind === 'staged' ? '--cached ' : ''}-- ${src.path}\`).`
              )
            }
          >
            <Icon name="claude" size={12} /> Claude
          </button>
          {!embedded && !(src.kind === 'unstaged' && src.untracked) && (
            <>
              <button className="small-btn" onClick={() => openFile(src.path, 'history')}>{t('history')}</button>
              <button className="small-btn" onClick={() => openFile(src.path, 'blame', src.kind === 'commit' ? src.hash : undefined)}>{t('blame')}</button>
            </>
          )}
          {src.kind !== 'commit' && (
            <button className="small-btn primary" onClick={fileAction}>
              {src.kind === 'unstaged' ? t('stageFile') : t('unstageFile')}
            </button>
          )}
          {!embedded && (
            <button className="icon-btn" title={t('closeEsc')} onClick={() => openDiff(null)}>
              <Icon name="close" size={14} />
            </button>
          )}
        </div>
      </div>
      <div className="diff-body" tabIndex={0} onKeyDown={(e) => !embedded && e.key === 'Escape' && openDiff(null)}>
        {fd === null && <div className="muted pad">{t('loading')}</div>}
        {fd?.binary && <div className="muted pad">{t('binary')}</div>}
        {fd && !fd.binary && fd.hunks.length === 0 && <div className="muted pad">{t('noChanges')}</div>}
        {fd?.hunks.map((h, hi) => {
          const hasSel = sel?.hunk === hi && sel.lines.size > 0
          return (
            <div className="hunk" key={hi}>
              <div className="hunk-head">
                <span className="hunk-range">{h.header}</span>
                {editable && (
                  <span className="hunk-actions">
                    {src.kind === 'unstaged' && (
                      <>
                        <button className="small-btn danger-ghost" onClick={() => apply(hi, hasSel ? sel!.lines : null, 'discard')}>
                          {hasSel ? t('discardLines') : t('discardHunk')}
                        </button>
                        <button className="small-btn primary" onClick={() => apply(hi, hasSel ? sel!.lines : null, 'stage')}>
                          {hasSel ? t('stageLines', { n: sel!.lines.size }) : t('stageHunk')}
                        </button>
                      </>
                    )}
                    {src.kind === 'staged' && (
                      <button className="small-btn" onClick={() => apply(hi, hasSel ? sel!.lines : null, 'unstage')}>
                        {hasSel ? t('unstageLines', { n: sel!.lines.size }) : t('unstageHunk')}
                      </button>
                    )}
                  </span>
                )}
              </div>
              <table className="diff-table">
                <tbody>
                  {h.lines.map((l, li) => (
                    <tr
                      key={li}
                      className={`dl ${l.kind}${sel?.hunk === hi && sel.lines.has(li) ? ' sel' : ''}${editable && (l.kind === 'add' || l.kind === 'del') ? ' pickable' : ''}`}
                      onMouseDown={(e) => clickLine(hi, li, e)}
                    >
                      <td className="ln">{l.oldNo ?? ''}</td>
                      <td className="ln">{l.newNo ?? ''}</td>
                      <td className="sign">{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ''}</td>
                      <td className="code">{l.kind === 'meta' ? <i>{l.text}</i> : l.text || ' '}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        })}
        {editable && fd && fd.hunks.length > 0 && <div className="diff-tip muted small">{t('diffTip')}</div>}
      </div>
    </div>
  )
}
