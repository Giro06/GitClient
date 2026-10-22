import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { t } from '../i18n'
import { allOf, Choice, compose, ConflictSeg, conflictIndexes, emptyChoice, isResolved, parseConflicts, ParsedFile, resolveConflict } from '../merge'
import { useRepo } from '../repo'
import { useUi } from '../ui'
import { Icon } from './Icon'

const stripFences = (s: string): string => s.replace(/^```[\w-]*\n/, '').replace(/\n?```\s*$/, '')

export function MergeTool({ path }: { path: string }) {
  const { repo, openMerge, run, refresh } = useRepo()
  const ui = useUi()
  const [file, setFile] = useState<ParsedFile | null>(null)
  const [choices, setChoices] = useState<Map<number, Choice>>(new Map())
  const [manual, setManual] = useState<string | null>(null) // whole-file hand edit overrides everything
  const [editing, setEditing] = useState<number | null>(null)
  const [thinking, setThinking] = useState<Set<number | 'file'>>(new Set())
  const [focus, setFocus] = useState(0)
  const oursRef = useRef<HTMLDivElement>(null)
  const theirsRef = useRef<HTMLDivElement>(null)
  const outRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    api.readFile(repo, path).then((c) => setFile(parseConflicts(c)))
  }, [repo, path])

  const conflicts = useMemo(() => (file ? conflictIndexes(file) : []), [file])
  const resolvedCount = conflicts.filter((i) => isResolved(choices.get(i))).length
  const output = useMemo(() => (manual ?? (file ? compose(file, choices) : '')), [file, choices, manual])

  const update = (idx: number, fn: (c: Choice) => Choice): void =>
    setChoices((m) => {
      const next = new Map(m)
      next.set(idx, fn(m.get(idx) ?? emptyChoice()))
      return next
    })

  const pick = (idx: number, mode: 'ours' | 'theirs' | 'both' | 'both-rev' | 'none'): void => {
    const s = file!.segs[idx] as ConflictSeg
    update(idx, () => ({
      ours: mode === 'theirs' || mode === 'none' ? new Set() : allOf(s.ours.length),
      theirs: mode === 'ours' || mode === 'none' ? new Set() : allOf(s.theirs.length),
      theirsFirst: mode === 'both-rev',
      custom: null
    }))
  }

  const toggleLine = (idx: number, side: 'ours' | 'theirs', line: number): void =>
    update(idx, (c) => {
      const set = new Set(c[side])
      if (set.has(line)) set.delete(line)
      else set.add(line)
      return { ...c, [side]: set, custom: null }
    })

  const toggleBlock = (idx: number, side: 'ours' | 'theirs'): void => {
    const s = file!.segs[idx] as ConflictSeg
    update(idx, (c) => {
      const full = c[side].size === s[side].length
      return { ...c, [side]: full ? new Set<number>() : allOf(s[side].length), custom: null }
    })
  }

  const pickAll = (side: 'ours' | 'theirs'): void => conflicts.forEach((i) => pick(i, side))

  const setThink = (k: number | 'file', on: boolean): void =>
    setThinking((s) => {
      const n = new Set(s)
      if (on) n.add(k)
      else n.delete(k)
      return n
    })

  const claudeBlock = async (idx: number): Promise<void> => {
    const s = file!.segs[idx] as ConflictSeg
    const before = file!.segs[idx - 1]?.kind === 'text' ? (file!.segs[idx - 1] as { lines: string[] }).lines.slice(-12) : []
    const after = file!.segs[idx + 1]?.kind === 'text' ? (file!.segs[idx + 1] as { lines: string[] }).lines.slice(0, 12) : []
    const input = [
      `FILE: ${path}`,
      '--- CONTEXT BEFORE ---', ...before,
      `--- OURS (${s.oursLabel}) ---`, ...s.ours,
      ...(s.base ? ['--- BASE (common ancestor) ---', ...s.base] : []),
      `--- THEIRS (${s.theirsLabel}) ---`, ...s.theirs,
      '--- CONTEXT AFTER ---', ...after
    ].join('\n')
    setThink(idx, true)
    const r = await api.claudeRun(
      repo,
      'Resolve this single git merge conflict hunk. Combine both sides\' intent where they do not contradict. ' +
        'Output ONLY the resolved lines that replace the conflict (not the context), with original indentation. No code fences, no commentary.',
      input
    )
    setThink(idx, false)
    if (!r.ok) return ui.toast(r.err.trim() || t('claudeFailed'), 'error')
    update(idx, (c) => ({ ...c, custom: stripFences(r.out).split(/\r?\n/) }))
  }

  const claudeFile = async (): Promise<void> => {
    setThink('file', true)
    const r = await api.claudeRun(
      repo,
      `Resolve every git conflict marker block in the file ${path} given on stdin. Keep both sides' intent where possible. ` +
        'Output ONLY the complete resolved file content. No code fences, no commentary.',
      output
    )
    setThink('file', false)
    if (!r.ok) return ui.toast(r.err.trim() || t('claudeFailed'), 'error')
    setManual(stripFences(r.out) + (output.endsWith('\n') && !r.out.endsWith('\n') ? '\n' : ''))
    ui.toast(t('mergeClaudeFileDone'), 'success')
  }

  const save = async (): Promise<void> => {
    const unresolved = manual === null ? conflicts.length - resolvedCount : /^<<<<<<< /m.test(manual) ? 1 : 0
    if (unresolved > 0 && !(await ui.confirm(t('mergeUnresolvedQ', { n: unresolved }), t('mergeUnresolvedMsg')))) return
    await api.writeFile(repo, path, output)
    if (unresolved === 0) await run('Resolve', ['add', '--', path])
    else await refresh()
    ui.toast(t('mergeSaved', { path }), 'success')
    if (unresolved === 0) openMerge(null)
  }

  const scrollTo = (n: number): void => {
    if (!conflicts.length) return
    const k = ((n % conflicts.length) + conflicts.length) % conflicts.length
    setFocus(k)
    for (const pane of [oursRef, theirsRef, outRef]) pane.current?.querySelector(`[data-seg="${conflicts[k]}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }

  const syncScroll = (from: React.RefObject<HTMLDivElement | null>, to: React.RefObject<HTMLDivElement | null>) => () => {
    if (from.current && to.current && Math.abs(to.current.scrollTop - from.current.scrollTop) > 1) to.current.scrollTop = from.current.scrollTop
  }

  if (!file) return <div className="muted pad">{t('loading')}</div>

  const side = (which: 'ours' | 'theirs') => {
    const ref = which === 'ours' ? oursRef : theirsRef
    const other = which === 'ours' ? theirsRef : oursRef
    const label = (file.segs.find((s) => s.kind === 'conflict') as ConflictSeg | undefined)?.[which === 'ours' ? 'oursLabel' : 'theirsLabel']
    return (
      <div className={`mt-pane ${which}`}>
        <div className="mt-pane-head">
          <span className={`mt-badge ${which}`}>{which === 'ours' ? 'A · OURS' : 'B · THEIRS'}</span>
          <span className="muted small">{label}</span>
          <button className="small-btn" onClick={() => pickAll(which)}>{which === 'ours' ? t('mergeTakeAllOurs') : t('mergeTakeAllTheirs')}</button>
        </div>
        <div className="mt-code" ref={ref} onScroll={syncScroll(ref, other)}>
          {file.segs.map((s, idx) =>
            s.kind === 'text' ? (
              <div key={idx} className="mt-text">
                {s.lines.map((l, k) => (
                  <div key={k} className="mt-line">{l || ' '}</div>
                ))}
              </div>
            ) : (
              <div key={idx} data-seg={idx} className={`mt-block ${which}${conflicts[focus] === idx ? ' focus' : ''}`}>
                <label className="mt-block-head">
                  <input
                    type="checkbox"
                    checked={(choices.get(idx)?.[which].size ?? 0) === s[which].length && s[which].length > 0 && choices.get(idx)?.custom == null}
                    onChange={() => toggleBlock(idx, which)}
                  />
                  {t('mergeConflictN', { n: conflicts.indexOf(idx) + 1 })}
                </label>
                {s[which].length === 0 && <div className="mt-line muted"><i>{t('mergeEmptySide')}</i></div>}
                {s[which].map((l, k) => {
                  const on = choices.get(idx)?.[which].has(k) && choices.get(idx)?.custom == null
                  return (
                    <div key={k} className={`mt-line pick${on ? ' on' : ''}`} onClick={() => toggleLine(idx, which, k)}>
                      <span className="mt-check">{on ? '✓' : ''}</span>
                      {l || ' '}
                    </div>
                  )
                })}
              </div>
            )
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="merge-tool">
      <div className="diff-head">
        <span className="diff-kind k-conflict">MERGE</span>
        <span className="diff-path">{path}</span>
        <span className={`mt-progress${resolvedCount === conflicts.length ? ' done' : ''}`}>
          {manual !== null ? t('mergeManual') : t('mergeProgress', { done: resolvedCount, total: conflicts.length })}
        </span>
        <div className="diff-actions">
          <button className="icon-btn" title={t('mergePrev')} onClick={() => scrollTo(focus - 1)}>↑</button>
          <button className="icon-btn" title={t('mergeNext')} onClick={() => scrollTo(focus + 1)}>↓</button>
          <button className="small-btn claude" disabled={thinking.has('file')} onClick={claudeFile}>
            <Icon name="claude" size={12} /> {thinking.has('file') ? t('writing') : t('mergeClaudeFile')}
          </button>
          <button className="small-btn primary" onClick={save}>{t('mergeSave')}</button>
          <button className="icon-btn" title={t('close')} onClick={() => openMerge(null)}><Icon name="close" size={14} /></button>
        </div>
      </div>
      <div className="mt-top">
        {side('ours')}
        {side('theirs')}
      </div>
      <div className="mt-out">
        <div className="mt-pane-head">
          <span className="mt-badge out">OUTPUT</span>
          {manual === null ? (
            <button className="small-btn" onClick={() => setManual(output)}>{t('mergeEditWhole')}</button>
          ) : (
            <button className="small-btn" onClick={() => setManual(null)}>{t('mergeBackToPicks')}</button>
          )}
        </div>
        {manual !== null ? (
          <textarea className="mt-manual" spellCheck={false} value={manual} onChange={(e) => setManual(e.target.value)} />
        ) : (
          <div className="mt-code" ref={outRef}>
            {file.segs.map((s, idx) => {
              if (s.kind === 'text')
                return (
                  <div key={idx} className="mt-text">
                    {s.lines.map((l, k) => <div key={k} className="mt-line">{l || ' '}</div>)}
                  </div>
                )
              const c = choices.get(idx)
              const lines = resolveConflict(s, c)
              return (
                <div key={idx} data-seg={idx} className={`mt-block out${lines ? ' resolved' : ''}${conflicts[focus] === idx ? ' focus' : ''}`}>
                  <div className="mt-actions">
                    <span className="muted small">{t('mergeConflictN', { n: conflicts.indexOf(idx) + 1 })}</span>
                    <button className="small-btn" onClick={() => pick(idx, 'ours')}>A</button>
                    <button className="small-btn" onClick={() => pick(idx, 'theirs')}>B</button>
                    <button className="small-btn" onClick={() => pick(idx, 'both')}>A+B</button>
                    <button className="small-btn" onClick={() => pick(idx, 'both-rev')}>B+A</button>
                    <button className="small-btn claude" disabled={thinking.has(idx)} onClick={() => claudeBlock(idx)}>
                      <Icon name="claude" size={11} /> {thinking.has(idx) ? '…' : 'Claude'}
                    </button>
                    <button className="small-btn" onClick={() => setEditing(editing === idx ? null : idx)}>{t('mergeEdit')}</button>
                    {lines && <button className="small-btn danger-ghost" onClick={() => pick(idx, 'none')}>{t('mergeReset')}</button>}
                    {c?.custom && <span className="mt-tag">{t('mergeCustom')}</span>}
                  </div>
                  {editing === idx ? (
                    <textarea
                      className="mt-block-edit"
                      autoFocus
                      spellCheck={false}
                      rows={Math.max(3, (lines ?? s.ours).length + 1)}
                      defaultValue={(lines ?? [...s.ours, ...s.theirs]).join('\n')}
                      onBlur={(e) => {
                        const v = e.target.value
                        update(idx, (x) => ({ ...x, custom: v === '' ? [] : v.split('\n') }))
                        setEditing(null)
                      }}
                    />
                  ) : lines ? (
                    lines.length ? lines.map((l, k) => <div key={k} className="mt-line">{l || ' '}</div>) : <div className="mt-line muted"><i>{t('mergeEmptyResult')}</i></div>
                  ) : (
                    <div className="mt-line muted"><i>{t('mergeUndecided')}</i></div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
