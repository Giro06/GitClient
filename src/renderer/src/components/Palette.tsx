import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { t } from '../i18n'
import { useActions, useRepo } from '../repo'
import { Icon } from './Icon'

interface Cmd {
  label: string
  hint?: string
  icon: string
  run(): void
}

/** Fuzzy match: every query word must appear in order-insensitive fashion; earlier hits rank higher. */
export function score(label: string, q: string): number {
  const l = label.toLowerCase()
  let total = 0
  for (const w of q.toLowerCase().split(/\s+/).filter(Boolean)) {
    const i = l.indexOf(w)
    if (i === -1) return -1
    total += i
  }
  return total
}

/** ⌘⇧P: every action, branch checkout and recent repo, searchable. */
export function Palette({ onClose, onOpenRepo, toggleTerm }: { onClose(): void; onOpenRepo(p: string): void; toggleTerm(): void }) {
  const { snap, undo } = useRepo()
  const a = useActions()
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const [recent, setRecent] = useState<string[]>([])
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    api.recentRepos().then(setRecent)
  }, [])

  const cmds = useMemo<Cmd[]>(() => {
    const list: Cmd[] = [
      { label: 'Fetch', icon: 'fetch', hint: '⌘L', run: () => a.fetch() },
      { label: 'Pull', icon: 'pull', run: () => a.pull() },
      { label: 'Push', icon: 'push', run: () => a.push() },
      { label: t('newBranch'), icon: 'branch', hint: '⌘B', run: () => a.createBranch() },
      { label: 'Stash', icon: 'stash', run: () => a.stash() },
      { label: 'Pop stash', icon: 'pop', run: () => snap.stashes.length && a.withAutoStash('Stash pop', ['stash', 'pop'], 'pop') },
      { label: t('stageAll'), icon: 'plus', hint: '⌘⇧S', run: () => a.stageAll() },
      { label: t('unstageAll'), icon: 'minus', hint: '⌘⇧U', run: () => a.unstageAll() },
      { label: t('undo'), icon: 'undo', hint: '⌘Z', run: () => undo.undo() },
      { label: t('redo'), icon: 'redo', hint: '⌘⇧Z', run: () => undo.redo() },
      { label: 'Terminal', icon: 'terminal', run: toggleTerm },
      { label: t('m_addRemote'), icon: 'cloud', run: () => a.addRemote() }
    ]
    for (const r of snap.refs.filter((x) => x.kind !== 'tag' && !x.isCurrent))
      list.push({ label: t('m_checkout', { name: r.name }), icon: r.kind === 'remote' ? 'cloud' : 'branch', run: () => a.checkoutBranch(r) })
    for (const p of recent.filter((x) => x !== snap.path))
      list.push({ label: `${t('openRepo')}: ${p.split(/[\\/]/).pop()}`, hint: p, icon: 'repo', run: () => onOpenRepo(p) })
    return list
  }, [snap, recent, a, undo, toggleTerm, onOpenRepo])

  const shown = useMemo(
    () =>
      cmds
        .map((c) => ({ c, s: q ? score(c.label, q) : 0 }))
        .filter((x) => x.s >= 0)
        .sort((x, y) => x.s - y.s)
        .map((x) => x.c)
        .slice(0, 60),
    [cmds, q]
  )

  const go = (c: Cmd | undefined): void => {
    if (!c) return
    onClose()
    c.run()
  }

  return (
    <div className="modal-backdrop palette-backdrop" onMouseDown={onClose}>
      <div className="palette" onMouseDown={(e) => e.stopPropagation()}>
        <div className="palette-input">
          <Icon name="search" size={14} />
          <input
            autoFocus
            placeholder={t('paletteHint')}
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              setSel(0)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose()
              else if (e.key === 'ArrowDown') {
                e.preventDefault()
                setSel((s) => Math.min(shown.length - 1, s + 1))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setSel((s) => Math.max(0, s - 1))
              } else if (e.key === 'Enter') go(shown[sel])
            }}
          />
        </div>
        <div className="palette-list" ref={listRef}>
          {shown.map((c, i) => (
            <div key={c.label + (c.hint ?? '')} className={`palette-item${i === sel ? ' on' : ''}`} onMouseEnter={() => setSel(i)} onClick={() => go(c)}>
              <Icon name={c.icon} size={13} />
              <span className="palette-label">{c.label}</span>
              {c.hint && <span className="palette-hint">{c.hint}</span>}
            </div>
          ))}
          {!shown.length && <div className="muted pad">{t('noMatches')}</div>}
        </div>
      </div>
    </div>
  )
}
