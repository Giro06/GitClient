import { useMemo, useState } from 'react'
import type { Ref, Stash } from '../../../shared/types'
import { useActions, useRepo } from '../repo'
import { MenuItem, useUi } from '../ui'
import { Icon } from './Icon'
import { refColor, trunkName } from '../branches'
import { t } from '../i18n'

export const DRAG_MIME = 'application/x-gitclient-branch'

/** Context menu for a branch/tag; shared with the ref pills in the graph. */
export function useRefMenu(): (ref: Ref) => MenuItem[] {
  const a = useActions()
  const { run, select, snap } = useRepo()
  return (ref) => {
    const cur = a.current
    if (ref.kind === 'tag')
      return [
        { label: t('gotoCommit'), onClick: () => select({ kind: 'commit', hash: ref.hash }) },
        { label: t('checkoutDetached'), onClick: () => run('Checkout', ['switch', '--detach', ref.name]) },
        { label: t('branchHere'), onClick: () => a.createBranch(ref.name) },
        { separator: true },
        { label: t('pushTag'), onClick: () => run(`Push ${ref.name}`, ['push', a.remotes()[0] ?? 'origin', ref.fullName]) },
        { label: t('deleteTag'), danger: true, onClick: () => run(`Delete tag ${ref.name}`, ['tag', '-d', ref.name]) }
      ]
    const isCur = ref.kind === 'head' && ref.name === cur
    const items: MenuItem[] = [
      ...(isCur ? [] : [{ label: t('checkout'), onClick: () => a.checkoutBranch(ref) }]),
      { label: t('gotoCommit'), onClick: () => select({ kind: 'commit', hash: ref.hash }) },
      { separator: true },
      // GitKraken-style: offer both directions, whatever is checked out.
      ...(cur && !isCur
        ? [
            { label: t('mergeInto', { src: ref.name, dst: cur }), onClick: () => a.mergeInto(ref.name, cur) },
            ...(ref.kind === 'head' ? [{ label: t('mergeInto', { src: cur, dst: ref.name }), onClick: () => a.mergeInto(cur, ref.name) }] : []),
            { label: t('rebaseOnto', { cur, onto: ref.name }), onClick: () => a.rebaseOnto(cur, ref.name) }
          ]
        : []),
      ...(isCur && a.trunk && a.trunk !== ref.name && snap.refs.some((x) => x.kind === 'head' && x.name === a.trunk)
        ? [
            { label: t('mergeInto', { src: ref.name, dst: a.trunk }), onClick: () => a.mergeInto(ref.name, a.trunk!) },
            { label: t('rebaseOnto', { cur: ref.name, onto: a.trunk }), onClick: () => a.rebaseOnto(ref.name, a.trunk!) }
          ]
        : []),
      { label: t('branchHere'), onClick: () => a.createBranch(ref.name) }
    ]
    if (ref.kind === 'head') {
      items.push(
        { separator: true },
        { label: t('push'), onClick: () => (isCur ? a.push() : run(`Push ${ref.name}`, ['push', '-u', a.remotes()[0] ?? 'origin', ref.name])) },
        { label: t('rename'), onClick: () => a.renameBranch(ref) },
        { label: t('delete'), danger: true, disabled: isCur, onClick: () => a.deleteBranch(ref) }
      )
    } else {
      items.push({ separator: true }, { label: t('deleteRemoteBranch'), danger: true, onClick: () => a.deleteBranch(ref) })
    }
    items.push(
      { separator: true },
      { label: t('claudeCompare'), disabled: isCur, onClick: () => a.compareClaude(ref.name) },
      { label: t('copyName'), onClick: () => navigator.clipboard.writeText(ref.name) }
    )
    return items
  }
}

interface TreeNode {
  name: string
  path: string
  children: Map<string, TreeNode>
  ref?: Ref
}

function buildTree(refs: Ref[], strip = 0): TreeNode {
  const root: TreeNode = { name: '', path: '', children: new Map() }
  for (const r of refs) {
    const parts = r.name.split('/').slice(strip)
    let node = root
    parts.forEach((p, i) => {
      const path = parts.slice(0, i + 1).join('/')
      let child = node.children.get(p)
      if (!child) {
        child = { name: p, path, children: new Map() }
        node.children.set(p, child)
      }
      node = child
    })
    node.ref = r
  }
  return root
}

export function Sidebar() {
  const { snap } = useRepo()
  const [filter, setFilter] = useState('')
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const f = filter.toLowerCase()
  const match = (r: { name: string }): boolean => !f || r.name.toLowerCase().includes(f)

  const locals = useMemo(() => snap.refs.filter((r) => r.kind === 'head' && match(r)), [snap.refs, f])
  const remotesByName = useMemo(() => {
    const m = new Map<string, Ref[]>()
    for (const r of snap.refs.filter((x) => x.kind === 'remote' && match(x))) {
      const remote = r.name.split('/')[0]
      m.set(remote, [...(m.get(remote) ?? []), r])
    }
    return m
  }, [snap.refs, f])
  const tags = useMemo(() => snap.refs.filter((r) => r.kind === 'tag' && match(r)).reverse(), [snap.refs, f])
  const stashes = snap.stashes.filter((s) => !f || s.message.toLowerCase().includes(f))

  const toggle = (k: string): void => setCollapsed((c) => ({ ...c, [k]: !c[k] }))

  return (
    <div className="sidebar">
      <div className="sb-search">
        <Icon name="search" size={13} />
        <input placeholder={t('filter')} value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      <div className="sb-scroll">
        <Section id="local" title={t('local')} count={locals.length} collapsed={collapsed} toggle={toggle}>
          <Tree node={buildTree(locals)} depth={0} collapsed={collapsed} toggle={toggle} prefix="local" />
        </Section>
        <Section id="remote" title={t('remote')} count={[...remotesByName.values()].reduce((n, l) => n + l.length, 0)} collapsed={collapsed} toggle={toggle}>
          {[...remotesByName.entries()].map(([remote, list]) => (
            <div key={remote}>
              <div className="sb-folder" style={{ paddingLeft: 14 }} onClick={() => toggle(`r:${remote}`)}>
                <span className={`caret${collapsed[`r:${remote}`] ? ' closed' : ''}`}>▾</span>
                <Icon name="cloud" size={13} />
                {remote}
              </div>
              {!collapsed[`r:${remote}`] && <Tree node={buildTree(list, 1)} depth={1} collapsed={collapsed} toggle={toggle} prefix={`r:${remote}`} />}
            </div>
          ))}
        </Section>
        <Section id="tags" title={t('tags')} count={tags.length} collapsed={collapsed} toggle={toggle} defaultClosed>
          {tags.map((t) => (
            <RefItem key={t.fullName} r={t} label={t.name} depth={0} />
          ))}
        </Section>
        <Section id="stash" title={t('stashes')} count={stashes.length} collapsed={collapsed} toggle={toggle}>
          {stashes.map((s) => (
            <StashItem key={s.ref} s={s} />
          ))}
        </Section>
      </div>
    </div>
  )
}

function Section(props: {
  id: string
  title: string
  count: number
  collapsed: Record<string, boolean>
  toggle: (k: string) => void
  defaultClosed?: boolean
  children: React.ReactNode
}) {
  const key = `s:${props.id}`
  const closed = props.collapsed[key] ?? props.defaultClosed ?? false
  return (
    <div className="sb-section">
      <div className="sb-header" onClick={() => props.toggle(key)}>
        <span className={`caret${closed ? ' closed' : ''}`}>▾</span>
        {props.title}
        <span className="sb-count">{props.count}</span>
      </div>
      {!closed && props.children}
    </div>
  )
}

function Tree({ node, depth, collapsed, toggle, prefix }: { node: TreeNode; depth: number; collapsed: Record<string, boolean>; toggle: (k: string) => void; prefix: string }) {
  const entries = [...node.children.values()].sort((a, b) => Number(!!a.ref && !a.children.size) - Number(!!b.ref && !b.children.size) || a.name.localeCompare(b.name))
  return (
    <>
      {entries.map((n) => {
        const key = `${prefix}:${n.path}`
        if (n.children.size === 0 && n.ref) return <RefItem key={key} r={n.ref} label={n.name} depth={depth} />
        return (
          <div key={key}>
            <div className="sb-folder" style={{ paddingLeft: 14 + depth * 12 }} onClick={() => toggle(key)}>
              <span className={`caret${collapsed[key] ? ' closed' : ''}`}>▾</span>
              <Icon name="folder" size={13} />
              {n.name}
            </div>
            {n.ref && !collapsed[key] && <RefItem r={n.ref} label={n.name} depth={depth + 1} />}
            {!collapsed[key] && <Tree node={n} depth={depth + 1} collapsed={collapsed} toggle={toggle} prefix={prefix} />}
          </div>
        )
      })}
    </>
  )
}

const focusBranch = (name: string | null): void => void window.dispatchEvent(new CustomEvent('focus-branch', { detail: name }))

function RefItem({ r, label, depth }: { r: Ref; label: string; depth: number }) {
  const { select, selection, snap } = useRepo()
  const color = r.kind === 'tag' ? undefined : refColor(r.name, trunkName(snap.refs, snap.status.branch))
  const a = useActions()
  const ui = useUi()
  const menu = useRefMenu()
  const [over, setOver] = useState(false)
  const isSel = selection?.kind === 'commit' && selection.hash === r.hash
  const draggable = r.kind !== 'tag'
  return (
    <div
      className={`sb-item${r.isCurrent ? ' current' : ''}${isSel ? ' selected' : ''}${over ? ' drop' : ''}`}
      style={{ paddingLeft: 26 + depth * 12 }}
      title={r.upstream ? `${r.name} ⇄ ${r.upstream}` : r.name}
      onClick={() => select({ kind: 'commit', hash: r.hash })}
      onMouseEnter={() => r.kind !== 'tag' && focusBranch(r.name)}
      onMouseLeave={() => focusBranch(null)}
      onDoubleClick={() => r.kind !== 'tag' && !r.isCurrent && a.checkoutBranch(r)}
      onContextMenu={(e) => ui.menu(e, menu(r))}
      draggable={draggable}
      onDragStart={(e) => e.dataTransfer.setData(DRAG_MIME, r.name)}
      onDragOver={(e) => {
        if (r.kind === 'head' && e.dataTransfer.types.includes(DRAG_MIME)) {
          e.preventDefault()
          setOver(true)
        }
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false)
        const src = e.dataTransfer.getData(DRAG_MIME)
        if (src) a.dropBranch(e, src, r.name)
      }}
    >
      {r.isCurrent ? (
        <span className="cur-dot" style={{ background: color }}><Icon name="check" size={11} /></span>
      ) : (
        <span className="ref-ico" style={{ color }}><Icon name={r.kind === 'tag' ? 'tag' : r.kind === 'remote' ? 'cloud' : 'branch'} size={12} /></span>
      )}
      <span className="sb-label">{label}</span>
      {(r.ahead || r.behind) ? (
        <span className="ab">
          {r.behind ? <span>↓{r.behind}</span> : null}
          {r.ahead ? <span>↑{r.ahead}</span> : null}
        </span>
      ) : null}
    </div>
  )
}

function StashItem({ s }: { s: Stash }) {
  const { run, select } = useRepo()
  const ui = useUi()
  return (
    <div
      className="sb-item"
      style={{ paddingLeft: 26 }}
      title={s.message}
      onClick={() => select({ kind: 'commit', hash: s.hash })}
      onContextMenu={(e) =>
        ui.menu(e, [
          { label: t('apply'), onClick: () => run('Stash apply', ['stash', 'apply', s.ref]) },
          { label: t('pop'), onClick: () => run('Stash pop', ['stash', 'pop', s.ref]) },
          { separator: true },
          { label: t('delete'), danger: true, onClick: async () => (await ui.confirm(t('deleteStashQ', { ref: s.ref }), s.message, true)) && run('Stash drop', ['stash', 'drop', s.ref]) }
        ])
      }
    >
      <Icon name="stash" size={12} />
      <span className="sb-label">{s.message.replace(/^(WIP on|On) [^:]+: /, '')}</span>
    </div>
  )
}
