import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import type { Ref, Stash } from '../../../shared/types'
import { useActions, useRepo } from '../repo'
import { useMenus } from '../menus'
import { useUi } from '../ui'
import { sendToClaude } from '../bridge'
import { Icon } from './Icon'
import { api } from '../api'
import { refColor, trunkName } from '../branches'
import { t } from '../i18n'
import { getPref, setPref } from '../prefs'
import { BranchFolders, displayPath, EMPTY_FOLDERS, groupByPrefix, isUserFolder, moveToFolder, prune, refKey, removeFolder, renameFolder } from '../branchFolders'
import type { MenuItem } from '../ui'

export const DRAG_MIME = 'application/x-gitclient-branch'
/** "kind:name" of the dragged ref, so a folder knows whether it is a local or a remote branch. */
const REFKEY_MIME = 'application/x-gitclient-refkey'

interface FoldersApi {
  folders: BranchFolders
  refs: Ref[]
  set(next: BranchFolders): void
}
const FoldersCtx = createContext<FoldersApi>({ folders: EMPTY_FOLDERS, refs: [], set: () => {} })

interface TreeNode {
  name: string
  path: string
  children: Map<string, TreeNode>
  ref?: Ref
}

function buildTree(refs: Ref[], pathOf: (r: Ref) => string[], emptyFolders: string[] = []): TreeNode {
  const root: TreeNode = { name: '', path: '', children: new Map() }
  const walk = (parts: string[]): TreeNode => {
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
    return node
  }
  for (const f of emptyFolders) walk(f.split('/'))
  for (const r of refs) walk(pathOf(r)).ref = r
  return root
}

export function Sidebar() {
  const { snap, prs, lfs, run, openRepo } = useRepo()
  const ui = useUi()
  const menus = useMenus()
  const a = useActions()
  const [filter, setFilter] = useState('')
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const folderKey = `branchFolders:${snap.path}`
  const [folders, setFolders] = useState<BranchFolders>(() => getPref(folderKey, EMPTY_FOLDERS))
  const saveFolders = (next: BranchFolders): void => {
    setFolders(next)
    setPref(folderKey, next)
  }
  const branchRefs = useMemo(() => snap.refs.filter((r) => r.kind !== 'tag'), [snap.refs])
  // deleted / renamed branches drop out of their folders
  useEffect(() => {
    const p = prune(folders, branchRefs)
    if (p !== folders) saveFolders(p)
  }, [branchRefs]) // eslint-disable-line react-hooks/exhaustive-deps
  const newFolder = async (refs: Ref[] = []): Promise<void> => {
    const v = await ui.prompt({ title: t('bfNew'), fields: [{ name: 'name', label: t('bfName'), placeholder: 'cpi' }], okLabel: t('create') })
    const name = String(v?.name ?? '').trim()
    if (name) saveFolders(moveToFolder(folders, refs, name))
  }
  const localsMenu = (e: React.MouseEvent): void => {
    const grouped = groupByPrefix(folders, snap.refs.filter((r) => r.kind === 'head'))
    menus.open(e, [
      { label: t('bfNew'), onClick: () => newFolder() },
      { label: t('bfGroupPrefix'), disabled: grouped === folders, onClick: () => saveFolders(grouped) }
    ])
  }
  const dropOut = (e: React.DragEvent): void => {
    const key = e.dataTransfer.getData(REFKEY_MIME)
    const ref = branchRefs.find((r) => refKey(r) === key)
    if (ref && folders.assign[key]) saveFolders(moveToFolder(folders, [ref], null))
  }
  const foldersApi: FoldersApi = { folders, refs: branchRefs, set: saveFolders }
  const f = filter.toLowerCase()
  const match = (r: { name: string }): boolean => !f || r.name.toLowerCase().includes(f)

  const locals = useMemo(() => snap.refs.filter((r) => r.kind === 'head' && match(r)), [snap.refs, f])
  const remotesByName = useMemo(() => {
    const m = new Map<string, Ref[]>(snap.remotes.map((name) => [name, []]))
    for (const r of snap.refs.filter((x) => x.kind === 'remote' && match(x))) {
      const remote = r.name.split('/')[0]
      m.set(remote, [...(m.get(remote) ?? []), r])
    }
    return m
  }, [snap.refs, f])
  const tags = useMemo(() => snap.refs.filter((r) => r.kind === 'tag' && match(r)).reverse(), [snap.refs, f])
  const stashes = snap.stashes.filter((s) => !f || s.message.toLowerCase().includes(f))

  // `closedNow` lets sections that start closed open on the first click.
  const toggle = (k: string, closedNow?: boolean): void => setCollapsed((c) => ({ ...c, [k]: closedNow === undefined ? !c[k] : !closedNow }))

  return (
    <div className="sidebar">
      <div className="sb-search">
        <Icon name="search" size={13} />
        <input placeholder={t('filter')} value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      <div className="sb-scroll">
        <FoldersCtx.Provider value={foldersApi}>
        <Section id="local" title={t('local')} count={locals.length} collapsed={collapsed} toggle={toggle} onContextMenu={localsMenu} onDropRef={dropOut} action={{ title: t('bfNew'), onClick: () => newFolder() }}>
          <Tree node={buildTree(locals, (r) => displayPath(r, folders), f ? [] : folders.folders)} depth={0} collapsed={collapsed} toggle={toggle} prefix="local" />
        </Section>
        <Section id="remote" title={t('remote')} action={{ title: t('m_addRemote'), onClick: () => a.addRemote() }} count={remotesByName.size} collapsed={collapsed} toggle={toggle} onDropRef={dropOut}>
          {[...remotesByName.entries()].map(([remote, list]) => (
            <div key={remote}>
              <div className="sb-folder" style={{ paddingLeft: 14 }} onClick={() => toggle(`r:${remote}`)} onContextMenu={(e) => menus.open(e, menus.remote(remote))}>
                <span className={`caret${collapsed[`r:${remote}`] ? ' closed' : ''}`}>▾</span>
                <Icon name="cloud" size={13} />
                {remote}
              </div>
              {!collapsed[`r:${remote}`] && <Tree node={buildTree(list, (r) => displayPath(r, folders, 1))} depth={1} collapsed={collapsed} toggle={toggle} prefix={`r:${remote}`} />}
            </div>
          ))}
        </Section>
        </FoldersCtx.Provider>
        {snap.worktrees.length > 1 && (
          <Section id="worktrees" title={t('wtSection')} count={snap.worktrees.length - 1} collapsed={collapsed} toggle={toggle} action={{ title: t('wtAdd'), onClick: () => a.addWorktree() }}>
            {snap.worktrees
              .filter((w) => !w.main)
              .map((w) => (
                <div
                  key={w.path}
                  className={`sb-item wt-item${w.prunable ? ' gone' : ''}`}
                  style={{ paddingLeft: 26 }}
                  title={w.path}
                  onDoubleClick={() => !w.prunable && openRepo(w.path)}
                  onContextMenu={(e) =>
                    ui.menu(e, [
                      { label: t('wtOpen'), disabled: w.prunable, onClick: () => openRepo(w.path) },
                      { label: t('wtOpenClaude'), disabled: w.prunable, onClick: () => a.openWorktreeWithClaude(w.path) },
                      { label: t('m_openInFm'), disabled: w.prunable, onClick: () => api.showInFolder(w.path, '.') },
                      { separator: true },
                      w.prunable
                        ? { label: t('wtPrune'), onClick: () => run(t('wtPrune'), ['worktree', 'prune']) }
                        : { label: t('wtRemove'), danger: true, onClick: () => a.removeWorktree(w) }
                    ])
                  }
                >
                  <Icon name="tree" size={12} />
                  <span className="sb-label">{w.branch ?? w.head?.slice(0, 7)}</span>
                  {w.dirty > 0 && <span className="wt-dirty" title={t('wtDirty', { n: w.dirty })}>{w.dirty}</span>}
                </div>
              ))}
          </Section>
        )}
        {prs && (
          <Section id="prs" title={t('prSection')} count={prs.length} collapsed={collapsed} toggle={toggle}>
            {prs.map((pr) => (
              <PrItem key={pr.number} pr={pr} />
            ))}
          </Section>
        )}
        {lfs?.used && (
          <Section id="lfs" title="LFS" count={lfs.locks.length} collapsed={collapsed} toggle={toggle}>
            {lfs.missing > 0 && (
              <div className="sb-item lfs-missing" style={{ paddingLeft: 26 }} onClick={() => a.lfsPull()}>
                <Icon name="pull" size={12} />
                <span className="sb-label">{t('lfsMissing', { n: lfs.missing })}</span>
              </div>
            )}
            {lfs.patterns.map((p) => (
              <div key={p} className="sb-item" style={{ paddingLeft: 26 }} onContextMenu={(e) => ui.menu(e, [{ label: t('lfsUntrack', { p }), danger: true, onClick: () => a.lfsUntrack(p) }])}>
                <Icon name="file" size={12} />
                <span className="sb-label">{p}</span>
              </div>
            ))}
            {lfs.locks.map((l) => (
              <div
                key={l.id}
                className="sb-item"
                style={{ paddingLeft: 26 }}
                title={`${l.path} · @${l.owner}`}
                onContextMenu={(e) =>
                  ui.menu(e, [
                    { label: t('lfsUnlock'), onClick: () => a.lfsUnlock(l.path) },
                    { label: t('lfsForceUnlock'), danger: true, onClick: () => a.lfsUnlock(l.path, true) }
                  ])
                }
              >
                <Icon name="lock" size={12} />
                <span className="sb-label">{l.path.split('/').pop()}</span>
                <span className="muted small">@{l.owner}</span>
              </div>
            ))}
          </Section>
        )}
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
  toggle: (k: string, closedNow?: boolean) => void
  defaultClosed?: boolean
  action?: { title: string; onClick(): void }
  onContextMenu?: (e: React.MouseEvent) => void
  /** a branch dropped on the header leaves its folder */
  onDropRef?: (e: React.DragEvent) => void
  children: React.ReactNode
}) {
  const key = `s:${props.id}`
  const closed = props.collapsed[key] ?? props.defaultClosed ?? false
  const [over, setOver] = useState(false)
  return (
    <div className="sb-section">
      <div
        className={`sb-header${over ? ' drop' : ''}`}
        onClick={() => props.toggle(key, closed)}
        onContextMenu={props.onContextMenu}
        onDragOver={(e) => {
          if (props.onDropRef && e.dataTransfer.types.includes(REFKEY_MIME)) {
            e.preventDefault()
            setOver(true)
          }
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          setOver(false)
          props.onDropRef?.(e)
        }}
      >
        <span className={`caret${closed ? ' closed' : ''}`}>▾</span>
        {props.title}
        <span className="sb-count">{props.count}</span>
        {props.action && (
          <button
            className="sb-add"
            title={props.action.title}
            onClick={(e) => {
              e.stopPropagation()
              props.action!.onClick()
            }}
          >
            <Icon name="plus" size={11} />
          </button>
        )}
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
            <FolderRow path={n.path} name={n.name} depth={depth} closed={!!collapsed[key]} onToggle={() => toggle(key)} />
            {n.ref && !collapsed[key] && <RefItem r={n.ref} label={n.name} depth={depth + 1} />}
            {!collapsed[key] && <Tree node={n} depth={depth + 1} collapsed={collapsed} toggle={toggle} prefix={prefix} />}
          </div>
        )
      })}
    </>
  )
}

/** A folder row: drop branches on it to move them in; user folders can be renamed or removed. */
function FolderRow({ path, name, depth, closed, onToggle }: { path: string; name: string; depth: number; closed: boolean; onToggle(): void }) {
  const { folders, refs, set } = useContext(FoldersCtx)
  const ui = useUi()
  const menus = useMenus()
  const [over, setOver] = useState(false)
  const mine = isUserFolder(folders, path)
  const menu = (e: React.MouseEvent): void => {
    const items: MenuItem[] = [
      {
        label: t('bfNewInside', { name }),
        onClick: async () => {
          const v = await ui.prompt({ title: t('bfNew'), fields: [{ name: 'name', label: t('bfName') }], okLabel: t('create') })
          const sub = String(v?.name ?? '').trim()
          if (sub) set(moveToFolder(folders, [], `${path}/${sub}`))
        }
      }
    ]
    if (mine)
      items.push(
        {
          label: t('bfRename'),
          onClick: async () => {
            const v = await ui.prompt({ title: t('bfRename'), fields: [{ name: 'name', label: t('bfName'), value: path }] })
            const to = String(v?.name ?? '').trim()
            if (to && to !== path) set(renameFolder(folders, path, to))
          }
        },
        { label: t('bfRemove'), onClick: () => set(removeFolder(folders, path)) }
      )
    menus.open(e, items)
  }
  return (
    <div
      className={`sb-folder${over ? ' drop' : ''}${mine ? ' user-folder' : ''}`}
      style={{ paddingLeft: 14 + depth * 12 }}
      onClick={onToggle}
      onContextMenu={menu}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(REFKEY_MIME)) {
          e.preventDefault()
          setOver(true)
        }
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false)
        const key = e.dataTransfer.getData(REFKEY_MIME)
        const ref = refs.find((r) => refKey(r) === key)
        if (!ref) return
        e.stopPropagation()
        set(moveToFolder(folders, [ref], path))
      }}
    >
      <span className={`caret${closed ? ' closed' : ''}`}>▾</span>
      <Icon name="folder" size={13} />
      {name}
    </div>
  )
}

const focusBranch = (name: string | null): void => void window.dispatchEvent(new CustomEvent('focus-branch', { detail: name }))

function RefItem({ r, label, depth }: { r: Ref; label: string; depth: number }) {
  const { select, selection, snap } = useRepo()
  const color = r.kind === 'tag' ? undefined : refColor(r.name, trunkName(snap.refs, snap.status.branch))
  const a = useActions()
  const menus = useMenus()
  const { filter } = useRepo()
  const hidden = filter.hidden.includes(r.fullName)
  const solo = filter.solo.includes(r.fullName)
  const [over, setOver] = useState(false)
  const isSel = selection?.kind === 'commit' && selection.hash === r.hash
  const draggable = r.kind !== 'tag'
  const { folders, set } = useContext(FoldersCtx)
  const ui = useUi()
  const inFolder = folders.assign[refKey(r)]
  const folderItems = (): MenuItem[] => [
    {
      label: t('bfMoveTo'),
      onClick: async () => {
        const v = await ui.prompt({
          title: t('bfMoveTo'),
          fields: [{ name: 'name', label: t('bfName'), value: inFolder ?? folders.folders[0] ?? '', placeholder: 'cpi' }],
          message: folders.folders.length ? t('bfExisting', { list: folders.folders.join(', ') }) : undefined,
          okLabel: t('bfMove')
        })
        const name = String(v?.name ?? '').trim()
        if (name) set(moveToFolder(folders, [r], name))
      }
    },
    ...(inFolder ? [{ label: t('bfTakeOut', { name: inFolder }), onClick: () => set(moveToFolder(folders, [r], null)) }] : [])
  ]
  return (
    <div
      className={`sb-item${r.isCurrent ? ' current' : ''}${isSel ? ' selected' : ''}${over ? ' drop' : ''}${hidden ? ' hidden-ref' : ''}${solo ? ' solo-ref' : ''}`}
      style={{ paddingLeft: 26 + depth * 12 }}
      title={[r.upstream ? `${r.name} ⇄ ${r.upstream}` : r.name, r.kind !== 'tag' && !r.isCurrent ? t('dblCheckout') : ''].filter(Boolean).join('\n')}
      onClick={() => select({ kind: 'commit', hash: r.hash })}
      onMouseEnter={() => r.kind !== 'tag' && focusBranch(r.name)}
      onMouseLeave={() => focusBranch(null)}
      onDoubleClick={() => r.kind !== 'tag' && !r.isCurrent && a.checkoutBranch(r)}
      onContextMenu={(e) => menus.open(e, menus.branch(r).then((items) => (r.kind === 'tag' ? items : [...items, { separator: true }, ...folderItems()])))}
      draggable={draggable}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_MIME, r.name)
        e.dataTransfer.setData(REFKEY_MIME, refKey(r))
      }}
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
      {(hidden || solo) && <span className="ref-flag">{solo ? 'SOLO' : <Icon name="eyeoff" size={11} />}</span>}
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
  const { select } = useRepo()
  const menus = useMenus()
  return (
    <div
      className="sb-item"
      style={{ paddingLeft: 26 }}
      title={s.message}
      onClick={() => select({ kind: 'commit', hash: s.hash })}
      onContextMenu={(e) => menus.open(e, menus.stash(s))}
    >
      <Icon name="stash" size={12} />
      <span className="sb-label">{s.message.replace(/^(WIP on|On) [^:]+: /, '')}</span>
    </div>
  )
}

export function CiDot({ ci }: { ci: import('../../../shared/types').CiState }) {
  if (!ci) return null
  return <span className={`ci-dot ${ci}`} title={t(`prCi_${ci}` as never)} />
}

function PrItem({ pr }: { pr: import('../../../shared/types').PullRequest }) {
  const { snap, select } = useRepo()
  const a = useActions()
  const ui = useUi()
  const target = snap.refs.find((r) => r.kind === 'head' && r.name === pr.head) ?? snap.refs.find((r) => r.kind === 'remote' && r.name.split('/').slice(1).join('/') === pr.head)
  return (
    <div
      className="sb-item pr-item"
      style={{ paddingLeft: 26 }}
      title={`#${pr.number} ${pr.title}\n${pr.head} → ${pr.base} · @${pr.author}`}
      onClick={() => target && select({ kind: 'commit', hash: target.hash })}
      onDoubleClick={() => a.checkoutPr(pr)}
      onContextMenu={(e) =>
        ui.menu(e, [
          { label: t('prCheckout'), onClick: () => a.checkoutPr(pr) },
          { label: t('prOpenOnGitHub'), onClick: () => window.open(pr.url) },
          { label: t('prCopyLink'), onClick: () => navigator.clipboard.writeText(pr.url) },
          { separator: true },
          {
            label: t('prReviewClaude'),
            onClick: () => sendToClaude(`Review pull request #${pr.number} "${pr.title}" (${pr.head} -> ${pr.base}). Fetch it if needed and look at \`git diff ${pr.base}...${pr.head}\`. Point out bugs, risks and missing tests.`)
          }
        ])
      }
    >
      <span className="pr-num">#{pr.number}</span>
      <span className="sb-label">{pr.title}</span>
      {pr.draft && <span className="badge-sm">draft</span>}
      <CiDot ci={pr.ci} />
    </div>
  )
}
