import { ReactNode, useEffect, useMemo, useState } from 'react'
import type { StatusFile } from '../../../shared/types'
import { t } from '../i18n'
import { getPref, setPref } from '../prefs'
import { Icon } from './Icon'
import { groupMeta, hasMeta } from '../unity'

export type ListMode = 'path' | 'tree'

/** Path list vs folder tree, shared by every file list and remembered (GitKraken's Path / Tree toggle). */
export function useListMode(): [ListMode, (m: ListMode) => void] {
  const [mode, setMode] = useState<ListMode>(() => getPref('fileListMode', 'path'))
  useEffect(() => {
    const h = (e: Event): void => setMode((e as CustomEvent<ListMode>).detail)
    window.addEventListener('filelist-mode', h)
    return () => window.removeEventListener('filelist-mode', h)
  }, [])
  const set = (m: ListMode): void => {
    setPref('fileListMode', m)
    window.dispatchEvent(new CustomEvent('filelist-mode', { detail: m }))
  }
  return [mode, set]
}

/** Fold Unity .meta files into their assets (on by default). */
export function useGroupMeta(): [boolean, (v: boolean) => void] {
  const [on, setOn] = useState<boolean>(() => getPref('groupMeta', true))
  useEffect(() => {
    const h = (e: Event): void => setOn((e as CustomEvent<boolean>).detail)
    window.addEventListener('group-meta', h)
    return () => window.removeEventListener('group-meta', h)
  }, [])
  const set = (v: boolean): void => {
    setPref('groupMeta', v)
    window.dispatchEvent(new CustomEvent('group-meta', { detail: v }))
  }
  return [on, set]
}

export function ListModeToggle({ files }: { files?: StatusFile[] }) {
  const [mode, setMode] = useListMode()
  const [group, setGroup] = useGroupMeta()
  return (
    <span className="list-mode" onClick={(e) => e.stopPropagation()}>
      {files && hasMeta(files) && (
        <button className={group ? 'on' : ''} title={t('groupMetaTip')} onClick={() => setGroup(!group)}>
          .meta
        </button>
      )}
      <button className={mode === 'path' ? 'on' : ''} title={t('viewAsPath')} onClick={() => setMode('path')}>
        <Icon name="list" size={12} />
      </button>
      <button className={mode === 'tree' ? 'on' : ''} title={t('viewAsTree')} onClick={() => setMode('tree')}>
        <Icon name="folder" size={12} />
      </button>
    </span>
  )
}

interface Dir {
  name: string
  path: string
  dirs: Map<string, Dir>
  files: StatusFile[]
}

function buildTree(files: StatusFile[]): Dir {
  const root: Dir = { name: '', path: '', dirs: new Map(), files: [] }
  for (const f of files) {
    const parts = f.path.split('/')
    let d = root
    parts.slice(0, -1).forEach((p, i) => {
      let next = d.dirs.get(p)
      if (!next) {
        next = { name: p, path: parts.slice(0, i + 1).join('/'), dirs: new Map(), files: [] }
        d.dirs.set(p, next)
      }
      d = next
    })
    d.files.push(f)
  }
  // Compact single-child folder chains ("Assets/Scripts/UI" as one row), like VS Code.
  const compact = (d: Dir): Dir => {
    for (const [k, c] of d.dirs) d.dirs.set(k, compact(c))
    if (d.path && d.files.length === 0 && d.dirs.size === 1) {
      const only = [...d.dirs.values()][0]
      return { ...only, name: `${d.name}/${only.name}` }
    }
    return d
  }
  return compact(root)
}

const count = (d: Dir): number => d.files.length + [...d.dirs.values()].reduce((n, x) => n + count(x), 0)

export interface RowOpts {
  /** tree mode: indentation level and show the file name only */
  depth?: number
}

export function FileList({ files: raw, className, render }: { files: StatusFile[]; className?: string; render(f: StatusFile, o: RowOpts): ReactNode }) {
  const [mode] = useListMode()
  const [group] = useGroupMeta()
  const files = useMemo(() => (group ? groupMeta(raw) : raw), [raw, group])
  const [closed, setClosed] = useState<Set<string>>(new Set())
  const tree = useMemo(() => (mode === 'tree' ? buildTree(files) : null), [files, mode])
  if (!tree) return <div className={`file-list ${className ?? ''}`}>{files.map((f) => render(f, {}))}</div>

  const toggle = (p: string): void =>
    setClosed((c) => {
      const n = new Set(c)
      if (n.has(p)) n.delete(p)
      else n.add(p)
      return n
    })
  const walk = (d: Dir, depth: number): ReactNode[] => {
    const out: ReactNode[] = []
    for (const sub of [...d.dirs.values()].sort((a, b) => a.name.localeCompare(b.name))) {
      const isClosed = closed.has(sub.path)
      out.push(
        <div key={`d:${sub.path}`} className="file-folder" style={{ paddingLeft: 10 + depth * 14 }} onClick={() => toggle(sub.path)} title={sub.path}>
          <span className={`caret${isClosed ? ' closed' : ''}`}>▾</span>
          <Icon name="folder" size={12} />
          <span className="file-folder-name">{sub.name}</span>
          <span className="muted small">{count(sub)}</span>
        </div>
      )
      if (!isClosed) out.push(...walk(sub, depth + 1))
    }
    for (const f of [...d.files].sort((a, b) => a.path.localeCompare(b.path))) out.push(render(f, { depth }))
    return out
  }
  return <div className={`file-list tree ${className ?? ''}`}>{walk(tree, 0)}</div>
}
