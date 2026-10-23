import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DiffSource } from '../../../shared/types'
import { api } from '../api'
import { sendToClaude } from '../bridge'
import { buildPatch, DiffLine, Hunk, pairChanges, parseDiff, splitRows, wordDiff } from '../diff'
import { getPref, setPref } from '../prefs'
import { highlightLine, languageFor } from '../highlight'
import { shortHash } from '../format'
import { useRepo } from '../repo'
import { useUi } from '../ui'
import { Icon } from './Icon'
import { ImageDiff, isImage } from './ImageDiff'
import { t } from '../i18n'

export function DiffView({ source, embedded }: { source?: DiffSource; embedded?: boolean } = {}) {
  const ctx = useRepo()
  const { repo, openDiff, refresh, snap, discard, openFile } = ctx
  const src = source ?? ctx.diff
  const ui = useUi()
  const [text, setText] = useState<string | null>(null)
  // Selected lines per hunk, for partial staging.
  const [sel, setSel] = useState<{ hunk: number; lines: Set<number>; anchor: number } | null>(null)

  // View options are remembered across diffs and restarts (GitKraken: hunk/inline/split, whitespace, wrap).
  const [mode, setModeState] = useState<'inline' | 'split'>(() => getPref('diffMode', 'inline'))
  const [ignoreWs, setIgnoreWsState] = useState<boolean>(() => getPref('diffIgnoreWs', false))
  const [wrap, setWrapState] = useState<boolean>(() => getPref('diffWrap', true))
  const setMode = (m: 'inline' | 'split'): void => (setModeState(m), setPref('diffMode', m))
  const setIgnoreWs = (v: boolean): void => (setIgnoreWsState(v), setPref('diffIgnoreWs', v))
  const setWrap = (v: boolean): void => (setWrapState(v), setPref('diffWrap', v))
  const bodyRef = useRef<HTMLDivElement>(null)
  const [hunkIdx, setHunkIdx] = useState(0)

  const load = useCallback(async () => {
    if (!src) return
    setText(await api.diff(repo, src, { ignoreWhitespace: ignoreWs }))
  }, [repo, src, ignoreWs])

  // Reload when the repo changes (stage/unstage elsewhere, external edits).
  useEffect(() => {
    load()
  }, [load, snap])

  const fd = useMemo(() => (text === null ? null : parseDiff(text)), [text])
  if (!src) return null

  const editable = (src.kind === 'unstaged' || src.kind === 'staged') && !(src.kind === 'unstaged' && src.untracked) && !ignoreWs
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

  const lang = languageFor(src.path)

  const jump = (d: 1 | -1): void => {
    if (!fd?.hunks.length) return
    const n = (hunkIdx + d + fd.hunks.length) % fd.hunks.length
    setHunkIdx(n)
    bodyRef.current?.querySelector(`[data-hunk="${n}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }

  const title =
    src.kind === 'commit'
      ? shortHash(src.hash)
      : src.kind === 'worktree'
        ? `${shortHash(src.hash)} → WIP`
        : src.kind === 'range'
          ? `${shortHash(src.from)}..${shortHash(src.to)}`
          : src.kind === 'staged'
            ? 'Staged'
            : src.untracked
              ? t('newFile')
              : 'Unstaged'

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
          {!embedded && !(src.kind === 'unstaged' && src.untracked) && src.kind !== 'range' && (
            <>
              <button className="small-btn" onClick={() => openFile(src.path, 'history')}>{t('history')}</button>
              <button className="small-btn" onClick={() => openFile(src.path, 'blame', src.kind === 'commit' ? src.hash : undefined)}>{t('blame')}</button>
            </>
          )}
          {(src.kind === 'unstaged' || src.kind === 'staged') && (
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
      <div className="diff-opts">
        <div className="seg-tabs">
          <button className={mode === 'inline' ? 'on' : ''} onClick={() => setMode('inline')}>{t('diffInline')}</button>
          <button className={mode === 'split' ? 'on' : ''} onClick={() => setMode('split')}>{t('diffSplit')}</button>
        </div>
        <label className="chk">
          <input type="checkbox" checked={ignoreWs} onChange={(e) => setIgnoreWs(e.target.checked)} /> {t('ignoreWhitespace')}
        </label>
        <label className="chk">
          <input type="checkbox" checked={wrap} onChange={(e) => setWrap(e.target.checked)} /> {t('wordWrap')}
        </label>
        <span className="diff-stats">
          {fd && !fd.binary && (
            <>
              <span className="plus">+{fd.hunks.reduce((n, h) => n + h.lines.filter((l) => l.kind === 'add').length, 0)}</span>
              <span className="minus">−{fd.hunks.reduce((n, h) => n + h.lines.filter((l) => l.kind === 'del').length, 0)}</span>
            </>
          )}
        </span>
        <button className="icon-btn" title={t('prevChange')} disabled={!fd?.hunks.length} onClick={() => jump(-1)}>↑</button>
        <button className="icon-btn" title={t('nextChange')} disabled={!fd?.hunks.length} onClick={() => jump(1)}>↓</button>
      </div>
      <div ref={bodyRef} className={`diff-body${wrap ? ' wrap' : ''}`} tabIndex={0} onKeyDown={(e) => !embedded && e.key === 'Escape' && openDiff(null)}>
        {fd === null && <div className="muted pad">{t('loading')}</div>}
        {fd?.binary && (isImage(src.path) ? <ImageDiff repo={repo} src={src} /> : <div className="muted pad">{t('binary')}</div>)}
        {fd && !fd.binary && fd.hunks.length === 0 && <div className="muted pad">{t('noChanges')}</div>}
        {fd?.hunks.map((h, hi) => {
          const hasSel = sel?.hunk === hi && sel.lines.size > 0
          return (
            <div className="hunk" key={hi} data-hunk={hi}>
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
              {mode === 'split' ? (
                <SplitHunk h={h} lang={lang} />
              ) : (
                <InlineHunk lang={lang} h={h} isSel={(li) => sel?.hunk === hi && sel.lines.has(li)} pickable={editable} onPick={(li, e) => clickLine(hi, li, e)} />
              )}
            </div>
          )
        })}
        {editable && fd && fd.hunks.length > 0 && <div className="diff-tip muted small">{t('diffTip')}</div>}
      </div>
    </div>
  )
}

/** Line text with the changed words of a modified line highlighted. */
/** Lines longer than this (Unity's serialized blobs, minified files) are cut until expanded. */
const LONG_LINE = 400

function Code({ line, partner, lang }: { line: DiffLine; partner?: DiffLine; lang: string | null }) {
  const [open, setOpen] = useState(false)
  if (line.kind === 'meta') return <i>{line.text}</i>
  const hl = (text: string) => ({ __html: highlightLine(text, lang) || ' ' })
  if (line.text.length > LONG_LINE && !open)
    return (
      <>
        <span dangerouslySetInnerHTML={hl(line.text.slice(0, LONG_LINE))} />
        <button className="long-more" onMouseDown={(e) => e.stopPropagation()} onClick={() => setOpen(true)}>
          {t('longLine', { n: (line.text.length - LONG_LINE).toLocaleString() })}
        </button>
      </>
    )
  if (!partner || (line.kind !== 'add' && line.kind !== 'del')) return <span dangerouslySetInnerHTML={hl(line.text)} />
  const w = line.kind === 'del' ? wordDiff(line.text, partner.text) : wordDiff(partner.text, line.text)
  if (!w) return <span dangerouslySetInnerHTML={hl(line.text)} />
  const segs = line.kind === 'del' ? w.a : w.b
  // each segment is highlighted on its own: tokens split by a word change still get color
  return (
    <>
      {segs.map((s, i) => (
        <span key={i} className={s.changed ? (line.kind === 'add' ? 'w-add' : 'w-del') : undefined} dangerouslySetInnerHTML={hl(s.text)} />
      ))}
    </>
  )
}

function InlineHunk({ h, isSel, pickable, onPick, lang }: { h: Hunk; isSel(i: number): boolean; pickable: boolean; onPick(i: number, e: React.MouseEvent): void; lang: string | null }) {
  const pairs = useMemo(() => pairChanges(h), [h])
  return (
    <table className="diff-table">
      <tbody>
        {h.lines.map((l, li) => (
          <tr key={li} className={`dl ${l.kind}${isSel(li) ? ' sel' : ''}${pickable && (l.kind === 'add' || l.kind === 'del') ? ' pickable' : ''}`} onMouseDown={(e) => onPick(li, e)}>
            <td className="ln">{l.oldNo ?? ''}</td>
            <td className="ln">{l.newNo ?? ''}</td>
            <td className="sign">{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ''}</td>
            <td className="code">
              <Code line={l} lang={lang} partner={pairs.has(li) ? h.lines[pairs.get(li)!] : undefined} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function SplitHunk({ h, lang }: { h: Hunk; lang: string | null }) {
  const rows = useMemo(() => splitRows(h), [h])
  const pairs = useMemo(() => pairChanges(h), [h])
  const cell = (side: 'left' | 'right', c?: { line: DiffLine; idx: number }) =>
    c ? (
      <>
        <td className="ln">{side === 'left' ? c.line.oldNo ?? '' : c.line.newNo ?? ''}</td>
        <td className={`code ${c.line.kind}`}>
          <Code line={c.line} lang={lang} partner={pairs.has(c.idx) ? h.lines[pairs.get(c.idx)!] : undefined} />
        </td>
      </>
    ) : (
      <>
        <td className="ln" />
        <td className="code empty" />
      </>
    )
  return (
    <table className="diff-table split-table">
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className="dl">
            {cell('left', r.left)}
            {cell('right', r.right)}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
