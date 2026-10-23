import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Commit, Ref } from '../../../shared/types'
import { api } from '../api'
import { authorHue, fullTime, initials, relTime, shortHash } from '../format'
import { assignBranches, BranchInfo, mergedBranchName, refColor, trunkName } from '../branches'
import { GraphRow, layout, PALETTE, Seg, WIP } from '../graph'
import { useActions, useRepo } from '../repo'
import { getPref, setPref } from '../prefs'
import { useUi } from '../ui'
import { Icon } from './Icon'
import { CiDot, DRAG_MIME } from './Sidebar'
import { useMenus } from '../menus'
import { avatarStyle, density, ROW_HEIGHTS } from '../appearance'
import { WipComposer } from './WipComposer'
import { t } from '../i18n'

const ROW_H = ROW_HEIGHTS[density()]
const LANE_W = 20
const PAD = 8
const NODE_R = ROW_H < 28 ? 8 : 9

const laneX = (i: number): number => PAD + i * LANE_W + LANE_W / 2
const yOf = (y: Seg['y1']): number => (y === 'top' ? 0 : y === 'mid' ? ROW_H / 2 : ROW_H)

function segPath(s: Seg): string {
  const x1 = laneX(s.x1)
  const x2 = laneX(s.x2)
  const y1 = yOf(s.y1)
  const y2 = yOf(s.y2)
  if (x1 === x2) return `M${x1} ${y1}L${x2} ${y2}`
  // Branch-out: leave the node horizontally then bend down. Converge: come down then bend into the node.
  if (s.y1 === 'mid') return `M${x1} ${y1}L${x2 - Math.sign(x2 - x1) * 8} ${y1}Q${x2} ${y1} ${x2} ${Math.min(y2, y1 + 8)}L${x2} ${y2}`
  return `M${x1} ${y1}L${x1} ${Math.max(y1, y2 - 8)}Q${x1} ${y2} ${x1 + Math.sign(x2 - x1) * 8} ${y2}L${x2} ${y2}`
}

interface RowProps {
  c: Commit
  g: GraphRow
  width: number
  refs: Ref[]
  selected: boolean
  isHead: boolean
  dim: boolean
  refsW: number
  dirtyCount: number
  ghost?: BranchInfo
  /** Branch-focus mode: 'out' rows fade so one branch's history stands out. */
  focus: 'none' | 'in' | 'out'
  trunk: string | null
  onFocus(name: string | null): void
  /** click with modifiers: plain = select, ⌘/Ctrl = toggle, Shift = range */
  onPick(hash: string, e: React.MouseEvent): void
  /** all selected hashes when this row is part of a multi-selection */
  multi: string[] | null
  cols: { author: boolean; date: boolean; sha: boolean }
}



const Row = memo(function Row({ c, g, width, refs, selected, isHead, dim, refsW, dirtyCount, ghost, focus, trunk, onFocus, onPick, multi, cols }: RowProps) {
  const a = useActions()
  const ui = useUi()
  const menus = useMenus()
  const [over, setOver] = useState(false)
  const isWip = c.hash === WIP
  const color = PALETTE[g.color]
  const isMerge = c.parents.length > 1
  const dropTarget = refs.find((r) => r.kind === 'head')

  const commitMenu = (e: React.MouseEvent): void => {
    if (isWip) {
      ui.menu(e, [
        { label: t('stash'), onClick: () => a.stash() },
        { label: t('discardAll'), danger: true, onClick: () => a.discardAll() }
      ])
      return
    }
    menus.open(e, menus.commit(c, refs, multi))
  }

  // Merge local + remote refs with the same branch name into one pill.
  const pills = useMemo(() => {
    const out: { label: string; local?: Ref; remote: Ref[]; tag?: Ref }[] = []
    for (const r of refs) {
      if (r.kind === 'tag') out.push({ label: r.name, remote: [], tag: r })
      else if (r.kind === 'head') out.push({ label: r.name, local: r, remote: [] })
    }
    for (const r of refs.filter((x) => x.kind === 'remote')) {
      const short = r.name.split('/').slice(1).join('/')
      const p = out.find((x) => x.local?.name === short)
      if (p) p.remote.push(r)
      else out.push({ label: r.name, remote: [r] })
    }
    return out.sort((x, y) => Number(!!y.local?.isCurrent) - Number(!!x.local?.isCurrent) || Number(!x.local) - Number(!y.local))
  }, [refs])

  const [refsOpen, setRefsOpen] = useState(false)
  const { prs, snap: rsnap } = useRepo()
  const wtOf = (p: (typeof pills)[number]) => (p.local && !p.local.isCurrent ? rsnap.worktrees.find((w) => !w.main && w.branch === p.local!.name) : undefined)
  const pr = (p: (typeof pills)[number]) => {
    const name = p.local?.name ?? p.remote[0]?.name.split('/').slice(1).join('/')
    return name ? prs?.find((x) => x.head === name) : undefined
  }
  const renderPill = (p: (typeof pills)[number], full: boolean) => {
    const r = p.local ?? p.tag ?? p.remote[0]
    const pc = p.tag ? color : refColor(r.name, trunk)
    return (
      <span
        key={p.label}
        className={`pill${p.local?.isCurrent ? ' current' : ''}${p.tag ? ' tag' : ''}${full ? ' full' : ''}`}
        style={{ ['--c' as string]: pc }}
        onMouseEnter={() => !p.tag && onFocus(r.name)}
        onMouseLeave={() => onFocus(null)}
        draggable={!p.tag}
        onDragStart={(e) => {
          e.stopPropagation()
          e.dataTransfer.setData(DRAG_MIME, r.name)
        }}
        onContextMenu={(e) => {
          e.stopPropagation()
          setRefsOpen(false)
          menus.open(e, menus.branch(r))
        }}
        onDoubleClick={(e) => {
          e.stopPropagation()
          if (!p.tag && !p.local?.isCurrent) a.checkoutBranch(r)
        }}
        title={[p.local?.name, ...p.remote.map((x) => x.name), p.tag?.name].filter(Boolean).join('\n')}
      >
        {p.local?.isCurrent && <Icon name="check" size={11} />}
        {wtOf(p) && (
          <span className="pill-wt" title={t('wtCheckedOutAt', { path: wtOf(p)!.path })}>
            <Icon name="tree" size={10} />
          </span>
        )}
        <span className="pill-label">{p.label}</span>
        {pr(p) && (
          <span className="pill-pr" title={`#${pr(p)!.number} ${pr(p)!.title}`} onClick={(e) => (e.stopPropagation(), window.open(pr(p)!.url))}>
            #{pr(p)!.number}
            <CiDot ci={pr(p)!.ci} />
          </span>
        )}
        {p.local && (p.local.ahead || p.local.behind) ? (
          <span className="pill-ab">
            {p.local.behind ? `↓${p.local.behind}` : ''}
            {p.local.ahead ? `↑${p.local.ahead}` : ''}
          </span>
        ) : null}
        {/* compact label: the cloud tells it is on the remote too; the full list also shows the local icon */}
        {full && p.local && <Icon name="repo" size={10} />}
        {p.remote.length > 0 && <Icon name="cloud" size={11} />}
        {p.tag && <Icon name="tag" size={10} />}
      </span>
    )
  }

  return (
    <div
      className={`g-row${selected ? ' selected' : ''}${isHead ? ' head' : ''}${dim ? ' dim' : ''}${over ? ' drop' : ''}${isWip ? ' wip' : ''}${focus === 'out' ? ' unfocused' : focus === 'in' ? ' focused' : ''}`}
      style={{ height: ROW_H, ['--lane' as string]: color }}
      onClick={(e) => onPick(c.hash, e)}
      onDoubleClick={() => !isWip && refs.find((r) => r.kind === 'head' && !r.isCurrent) && a.checkoutBranch(refs.find((r) => r.kind === 'head')!)}
      onContextMenu={commitMenu}
      onDragOver={(e) => {
        if (dropTarget && e.dataTransfer.types.includes(DRAG_MIME)) {
          e.preventDefault()
          setOver(true)
        }
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false)
        const src = e.dataTransfer.getData(DRAG_MIME)
        if (src && dropTarget) a.dropBranch(e, src, dropTarget.name)
      }}
    >
      <div className="g-refs" style={{ width: refsW }} onMouseEnter={() => pills.length > 1 && setRefsOpen(true)} onMouseLeave={(e) => !(e.relatedTarget as HTMLElement | null)?.closest?.('.refs-pop') && setRefsOpen(false)}>
        {/* One readable label + a "+N" badge; hovering opens every ref at full length (GitKraken style). */}
        {pills.slice(0, 1).map((p) => renderPill(p, false))}
        {pills.length > 1 && (
          <span className="pill more" style={{ ['--c' as string]: color }} onMouseEnter={() => setRefsOpen(true)}>
            +{pills.length - 1}
          </span>
        )}
        {pills.length === 0 && ghost && (
          <span
            className="pill ghost"
            style={{ ['--c' as string]: PALETTE[ghost.color] }}
            title={t('ghostBranchTip', { name: ghost.name })}
            onMouseEnter={() => onFocus(ghost.name)}
            onMouseLeave={() => onFocus(null)}
          >
            <span className="pill-label">{ghost.name}</span>
          </span>
        )}
        {(pills.length > 0 || ghost) && <span className="pill-line" style={{ background: pills.length ? color : PALETTE[ghost!.color] }} />}
      </div>
      {refsOpen && pills.length > 1 && (
        <div className="refs-pop" style={{ minWidth: refsW - 6 }} onMouseLeave={() => setRefsOpen(false)}>
          {pills.map((p) => renderPill(p, true))}
        </div>
      )}
      <svg className="g-svg" width={width} height={ROW_H}>
        {/* connector from the branch label to its commit, like GitKraken */}
        {(pills.length > 0 || ghost) && (
          <line
            x1={0}
            y1={ROW_H / 2}
            x2={laneX(g.col) - NODE_R - 1}
            y2={ROW_H / 2}
            stroke={pills.length ? color : PALETTE[ghost!.color]}
            strokeWidth={1.5}
            strokeDasharray={pills.length ? undefined : '3 3'}
            opacity={0.85}
          />
        )}
        {g.segs.map((s, i) => (
          <path key={i} d={segPath(s)} stroke={PALETTE[s.color]} strokeWidth={s.x1 === 0 && s.x2 === 0 && trunk ? 2.6 : 2.2} fill="none" strokeDasharray={s.dashed ? '3 3' : undefined} strokeLinecap="round" />
        ))}
        {isWip ? (
          <circle cx={laneX(g.col)} cy={ROW_H / 2} r={NODE_R - 1} fill="var(--bg)" stroke={color} strokeWidth={2} strokeDasharray="3 2.5" />
        ) : isMerge ? (
          <circle cx={laneX(g.col)} cy={ROW_H / 2} r={5} fill={color} stroke="var(--bg)" strokeWidth={1.5} />
        ) : (
          <g>
            <circle cx={laneX(g.col)} cy={ROW_H / 2} r={NODE_R + 1.5} fill={color} />
            <circle cx={laneX(g.col)} cy={ROW_H / 2} r={NODE_R - 0.5} style={{ fill: avatarStyle(authorHue(c.author)).background }} />
            <text x={laneX(g.col)} y={ROW_H / 2 + 3.5} textAnchor="middle" fontSize="9" fontWeight="700" style={{ fill: avatarStyle(authorHue(c.author)).color }}>
              {initials(c.author)}
            </text>
          </g>
        )}
      </svg>
      <div className="g-msg" title={isWip ? '' : `${c.subject}\n${c.author} · ${fullTime(c.date)} · ${shortHash(c.hash)}`}>
        {isWip && selected ? (
          <WipComposer />
        ) : isWip ? (
          <span className="wip-label">
            // WIP <span className="wip-count">{t('files', { n: dirtyCount })}</span>
          </span>
        ) : isMerge ? (
          <MergeSubject subject={c.subject} trunk={trunk} />
        ) : (
          c.subject
        )}
      </div>
      {cols.author && <div className="g-author">{isWip ? '' : c.author}</div>}
      {cols.date && <div className="g-date" title={isWip ? '' : fullTime(c.date)}>{isWip ? '' : relTime(c.date)}</div>}
      {cols.sha && <div className="g-sha">{isWip ? '' : shortHash(c.hash)}</div>}
    </div>
  )
})

/** "Merge branch 'feature/x' into main" -> muted text with the branch name in its own color. */
function MergeSubject({ subject, trunk }: { subject: string; trunk: string | null }) {
  const name = mergedBranchName(subject)
  if (!name) return <span className="merge-msg">{subject}</span>
  const i = subject.indexOf(name)
  return (
    <span className="merge-msg">
      {subject.slice(0, i)}
      <b style={{ color: refColor(name, trunk) }}>{name}</b>
      {subject.slice(i + name.length)}
    </span>
  )
}

export function GraphView() {
  const { snap, repo, selection, select, layout: uiLayout, setLayout, filter, setFilter } = useRepo()
  const ui = useUi()
  const st = snap.status
  const dirtyCount = st.staged.length + st.unstaged.length + st.conflicted.length
  const scroller = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewH, setViewH] = useState(800)
  const [query, setQuery] = useState('')
  const [refsW, setRefsW] = useState(() => getPref<number>('refsW', 230))

  const commits = useMemo<Commit[]>(() => {
    if (!dirtyCount) return snap.commits
    const wip: Commit = { hash: WIP, parents: st.head ? [st.head] : [], author: '', email: '', date: Date.now() / 1000, subject: '' }
    return [wip, ...snap.commits]
  }, [snap.commits, dirtyCount, st.head])

  const trunk = useMemo(() => trunkName(snap.refs, st.branch), [snap.refs, st.branch])
  const branchMap = useMemo(() => assignBranches(snap.commits, snap.refs, st.branch, PALETTE.length), [snap.commits, snap.refs, st.branch])
  const { rows, maxWidth } = useMemo(() => {
    const pinned = new Set(branchMap.mainChain)
    // WIP sits on the trunk lane only when the trunk tip itself is checked out.
    const trunkTip = snap.commits.find((c) => pinned.has(c.hash))?.hash
    if (commits[0]?.hash === WIP && st.head && st.head === trunkTip && st.branch === trunk) pinned.add(WIP)
    return layout(commits, {
      pinned,
      colorOf: (h) => (h === WIP ? (st.head ? branchMap.byCommit.get(st.head)?.color : 0) : branchMap.byCommit.get(h)?.color)
    })
  }, [commits, branchMap, st.head, st.branch, trunk, snap.commits])

  // Hovering a branch pill (here or in the sidebar) fades every commit that is not on that branch.
  const [focusBranch, setFocusBranch] = useState<string | null>(null)
  useEffect(() => {
    const h = (e: Event): void => setFocusBranch((e as CustomEvent<string | null>).detail)
    window.addEventListener('focus-branch', h)
    return () => window.removeEventListener('focus-branch', h)
  }, [])
  const focusName = focusBranch
  const onFocus = useCallback((name: string | null) => setFocusBranch(name), [])
  const focusOf = (hash: string): 'none' | 'in' | 'out' => {
    if (!focusName) return 'none'
    const b = hash === WIP ? undefined : branchMap.byCommit.get(hash)
    const n = b?.name
    return n && (n === focusName || n === focusName.replace(/^[^/]+\//, '') || focusName === n.replace(/^[^/]+\//, '')) ? 'in' : 'out'
  }

  const refsByHash = useMemo(() => {
    const m = new Map<string, Ref[]>()
    for (const r of snap.refs) m.set(r.hash, [...(m.get(r.hash) ?? []), r])
    return m
  }, [snap.refs])

  // Search: message / author / sha locally; file path and code change (pickaxe) through git.
  const [searchKind, setSearchKind] = useState<'text' | 'path' | 'code'>('text')
  const [found, setFound] = useState<Set<string> | null>(null)
  const q = query.trim().toLowerCase()
  useEffect(() => {
    if (searchKind === 'text' || !query.trim()) return setFound(null)
    let live = true
    const id = setTimeout(() => api.searchCommits(repo, searchKind, query.trim()).then((h) => live && setFound(new Set(h))), 300)
    return () => {
      live = false
      clearTimeout(id)
    }
  }, [searchKind, query, repo, snap.commits])
  const matches = useMemo(() => {
    if (!q) return null
    const s = new Set<number>()
    commits.forEach((c, i) => {
      if (searchKind === 'text' ? c.subject.toLowerCase().includes(q) || c.author.toLowerCase().includes(q) || c.hash.startsWith(q) : found?.has(c.hash)) s.add(i)
    })
    return s
  }, [q, commits, searchKind, found])

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const ro = new ResizeObserver(() => setViewH(el.clientHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const multi = selection?.kind === 'multi' ? selection.hashes : null
  const multiSet = useMemo(() => new Set(multi ?? []), [multi])
  const selIndex = useMemo(() => {
    if (!selection) return -1
    if (selection.kind === 'wip') return commits[0]?.hash === WIP ? 0 : -1
    if (selection.kind === 'multi') return commits.findIndex((c) => c.hash === selection.hashes[0])
    return commits.findIndex((c) => c.hash === selection.hash)
  }, [selection, commits])

  // ⌘/Ctrl-click toggles a commit in a multi-selection, Shift-click selects a range (GitKraken).
  const onPick = useCallback(
    (hash: string, e: React.MouseEvent) => {
      if (hash === WIP) {
        select({ kind: 'wip' })
        // clicking the WIP row means "I want to commit": focus the inline message box
        setTimeout(() => document.querySelector<HTMLInputElement>('.tab-page:not([style*="none"]) .wip-input')?.focus(), 30)
        return
      }
      const curHashes = selection?.kind === 'multi' ? selection.hashes : selection?.kind === 'commit' ? [selection.hash] : []
      const order = (hs: string[]): string[] => commits.filter((c) => hs.includes(c.hash)).map((c) => c.hash)
      if (e.metaKey || e.ctrlKey) {
        const next = curHashes.includes(hash) ? curHashes.filter((h) => h !== hash) : [...curHashes, hash]
        if (next.length === 0) return select(null)
        return select(next.length === 1 ? { kind: 'commit', hash: next[0] } : { kind: 'multi', hashes: order(next) })
      }
      if (e.shiftKey && curHashes.length) {
        const a = commits.findIndex((c) => c.hash === curHashes[0])
        const b = commits.findIndex((c) => c.hash === hash)
        const range = commits.slice(Math.min(a, b), Math.max(a, b) + 1).filter((c) => c.hash !== WIP).map((c) => c.hash)
        return select(range.length === 1 ? { kind: 'commit', hash } : { kind: 'multi', hashes: range })
      }
      select({ kind: 'commit', hash })
    },
    [selection, commits, select]
  )

  const headerMenu = (e: React.MouseEvent): void => {
    const cols = uiLayout.columns
    const toggle = (k: keyof typeof cols): void => setLayout({ ...uiLayout, columns: { ...cols, [k]: !cols[k] } })
    ui.menu(e, [
      { label: `${cols.author ? '✓ ' : '   '}${t('colAuthorLabel')}`, onClick: () => toggle('author') },
      { label: `${cols.date ? '✓ ' : '   '}${t('colDateLabel')}`, onClick: () => toggle('date') },
      { label: `${cols.sha ? '✓ ' : '   '}SHA`, onClick: () => toggle('sha') }
    ])
  }

  // Keep the selected row in view when selection comes from elsewhere (sidebar, keyboard).
  useEffect(() => {
    const el = scroller.current
    if (!el || selIndex < 0) return
    const top = selIndex * ROW_H
    if (top < el.scrollTop) el.scrollTop = top - ROW_H
    else if (top + ROW_H > el.scrollTop + el.clientHeight) el.scrollTop = top - el.clientHeight + ROW_H * 2
  }, [selIndex])

  const onKey = (e: React.KeyboardEvent): void => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const down = e.key === 'ArrowDown' || e.key === 'j'
    const up = e.key === 'ArrowUp' || e.key === 'k'
    if (!down && !up) return
    e.preventDefault()
    const n = Math.max(0, Math.min(commits.length - 1, selIndex + (down ? 1 : -1)))
    const c = commits[n]
    if (c) select(c.hash === WIP ? { kind: 'wip' } : { kind: 'commit', hash: c.hash })
  }

  const jumpNext = (): void => {
    if (!matches?.size) return
    const sorted = [...matches].sort((x, y) => x - y)
    const next = sorted.find((i) => i > selIndex) ?? sorted[0]
    const c = commits[next]
    select(c.hash === WIP ? { kind: 'wip' } : { kind: 'commit', hash: c.hash })
  }

  const start = Math.max(0, Math.floor(scrollTop / ROW_H) - 10)
  const end = Math.min(commits.length, Math.ceil((scrollTop + viewH) / ROW_H) + 10)
  // The graph column fits the lanes on screen, not the widest point of all history.
  let visibleLanes = 1
  for (let i = start; i < end; i++) visibleLanes = Math.max(visibleLanes, rows[i]?.width ?? 1)
  const graphW = Math.max(64, Math.min(PAD * 2 + Math.min(visibleLanes, maxWidth) * LANE_W, 420))

  const startResize = (e: React.MouseEvent): void => {
    const x0 = e.clientX
    const w0 = refsW
    const move = (ev: MouseEvent): void => setRefsW(Math.max(80, Math.min(420, w0 + ev.clientX - x0)))
    const up = (): void => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      setRefsW((w) => (setPref('refsW', w), w))
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  if (!commits.length)
    return (
      <div className="empty-graph">
        <p>{t('noCommits')}</p>
        <p className="muted">{t('noCommitsHint')}</p>
      </div>
    )

  return (
    <div className="graph" tabIndex={0} onKeyDown={onKey}>
      {(filter.hidden.length > 0 || filter.solo.length > 0) && (
        <div className="filter-bar">
          <Icon name={filter.solo.length ? 'branch' : 'eyeoff'} size={12} />
          {filter.solo.length
            ? t('soloing', { names: filter.solo.map((x) => x.replace(/^refs\/(heads|remotes)\//, '')).join(', ') })
            : t('hiddenN', { n: filter.hidden.length })}
          <button className="small-btn" onClick={() => setFilter({ hidden: [], solo: [] })}>{t('showAll')}</button>
        </div>
      )}
      <div className="g-head" onContextMenu={headerMenu}>
        <div style={{ width: refsW }} className="gh-cell">
          {t('colRefs')}
          <span className="col-resize" onMouseDown={startResize} />
        </div>
        <div style={{ width: graphW }} className="gh-cell">{t('colGraph')}</div>
        <div className="gh-cell g-msg">
          {t('colMessage')}
          <div className="g-search">
            <Icon name="search" size={12} />
            <select className="g-search-kind" value={searchKind} onChange={(e) => setSearchKind(e.target.value as 'text' | 'path' | 'code')} aria-label={t('searchKind')}>
              <option value="text">{t('searchText')}</option>
              <option value="path">{t('searchPath')}</option>
              <option value="code">{t('searchCode')}</option>
            </select>
            <input
              placeholder={searchKind === 'text' ? t('searchPh') : searchKind === 'path' ? t('searchPathPh') : t('searchCodePh')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation()
                if (e.key === 'Enter') jumpNext()
                if (e.key === 'Escape') setQuery('')
              }}
            />
            {matches && <span className="g-search-n">{matches.size}</span>}
          </div>
        </div>
        {uiLayout.columns.author && <div className="gh-cell g-author">{t('colAuthor')}</div>}
        {uiLayout.columns.date && <div className="gh-cell g-date">{t('colDate')}</div>}
        {uiLayout.columns.sha && <div className="gh-cell g-sha">SHA</div>}
        <button className="icon-btn gh-cols" title={t('columnSettings')} onClick={headerMenu}>
          <Icon name="columns" size={13} />
        </button>
      </div>
      <div className="g-body" ref={scroller} onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}>
        <div style={{ height: commits.length * ROW_H, position: 'relative' }}>
          <div style={{ position: 'absolute', top: start * ROW_H, left: 0, right: 0 }}>
            {commits.slice(start, end).map((c, k) => {
              const i = start + k
              return (
                <Row
                  key={c.hash}
                  c={c}
                  g={rows[i]}
                  width={graphW}
                  refs={refsByHash.get(c.hash) ?? []}
                  selected={multi ? multiSet.has(c.hash) : i === selIndex}
                  isHead={c.hash === st.head}
                  dim={!!matches && !matches.has(i)}
                  ghost={branchMap.ghosts.get(c.hash)}
                  focus={focusOf(c.hash)}
                  trunk={trunk}
                  onFocus={onFocus}
                  refsW={refsW}
                  dirtyCount={dirtyCount}
                  onPick={onPick}
                  multi={multiSet.has(c.hash) ? multi : null}
                  cols={uiLayout.columns}
                />
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
