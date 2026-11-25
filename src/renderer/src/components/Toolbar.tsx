import { useEffect, useState } from 'react'
import { api } from '../api'
import { sendToClaude } from '../bridge'
import { useActions, useRepo } from '../repo'
import { useUi } from '../ui'
import { Icon } from './Icon'
import { CloneGitHub } from './CloneGitHub'
import { IdentityChip } from './Profiles'
import { NextStepButton } from './NextStepButton'
import { getPref, setPref } from '../prefs'
import { t } from '../i18n'

interface Props {
  onClose(): void
  onSwitch(path: string): void
  termOpen: boolean
  toggleTerm(): void
}

export function Toolbar({ onClose, onSwitch, termOpen, toggleTerm }: Props) {
  const { snap, busy, progress, run, undo, active } = useRepo()
  const a = useActions()
  const ui = useUi()
  const st = snap.status
  const [recent, setRecent] = useState<string[]>([])
  const [ghClone, setGhClone] = useState(false)
  useEffect(() => {
    api.recentRepos().then(setRecent)
  }, [snap.path])

  // Keyboard shortcuts dispatched by the repo view (⌘L, ⌘B, ⌘⇧S, ⌘⇧U).
  useEffect(() => {
    if (!active) return
    const h = (e: Event): void => {
      const what = (e as CustomEvent<string>).detail
      if (what === 'fetch') a.fetch()
      else if (what === 'branch') a.createBranch()
      else if (what === 'stageAll') a.stageAll()
      else if (what === 'unstageAll') a.unstageAll()
    }
    window.addEventListener('gc-action', h)
    return () => window.removeEventListener('gc-action', h)
  })

  const repoMenu = (e: React.MouseEvent): void => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    ui.menu({ clientX: r.left, clientY: r.bottom + 4 }, [
      ...recent.filter((p) => p !== snap.path).slice(0, 10).map((p) => ({ label: p.split(/[\\/]/).pop(), hint: p, onClick: () => onSwitch(p) })),
      { separator: true },
      { label: t('cloneFromGitHub'), onClick: () => setGhClone(true) },
      { label: t('openOtherRepo'), onClick: async () => { const p = await api.openRepoDialog(); if (p) onSwitch(p) } },
      { label: t('closeRepo'), onClick: onClose }
    ])
  }

  const dropdown = (e: React.MouseEvent, items: Parameters<typeof ui.menu>[1]): void => {
    e.stopPropagation()
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    ui.menu({ clientX: r.left, clientY: r.bottom + 4 }, items)
  }

  return (
    <div className="toolbar">
      <div className="tb-left">
        <button className="repo-btn" onClick={repoMenu}>
          <Icon name="repo" />
          <span className="repo-name">{snap.name}</span>
          <span className="repo-branch">
            <Icon name="branch" size={12} />
            {st.branch ?? `detached @ ${st.head?.slice(0, 7) ?? '—'}`}
          </span>
          <Icon name="chevron" size={10} />
        </button>
        <IdentityChip />
      </div>
      <div className="tb-center">
        <button className="tb-btn" onClick={undo.undo} disabled={!undo.canUndo} title={undo.canUndo ? `${t('undo')}: ${undo.canUndo} (⌘Z)` : t('nothingToUndo')}>
          <Icon name="undo" />
          <span>{t('undo')}</span>
        </button>
        <button className="tb-btn" onClick={undo.redo} disabled={!undo.canRedo} title={undo.canRedo ? `${t('redo')}: ${undo.canRedo} (⌘⇧Z)` : t('nothingToRedo')}>
          <Icon name="redo" />
          <span>{t('redo')}</span>
        </button>
        <div className="tb-sep" />
        <button
          className="tb-btn"
          disabled={!!busy}
          onClick={() => a.fetch()}
          title={t('tipFetch')}
          onContextMenu={(e) => {
            const cur = getPref<number>('autoFetchMinutes', 5)
            ui.menu(e, [
              { label: t('autoFetch'), disabled: true },
              ...[0, 1, 5, 15, 30].map((n) => ({
                label: `${cur === n ? '✓ ' : '   '}${n ? t('autoFetchEvery', { n }) : t('autoFetchOff')}`,
                onClick: () => setPref('autoFetchMinutes', n)
              }))
            ])
          }}
        >
          <Icon name="fetch" />
          <span>Fetch</span>
        </button>
        <div className="tb-split">
          <button className="tb-btn" disabled={!!busy} onClick={() => a.pull()} title={t('tipPull')}>
            <Icon name="pull" />
            <span>Pull{st.behind ? <b className="badge">{st.behind}</b> : null}</span>
          </button>
          <button
            className="tb-caret"
            onClick={(e) =>
              dropdown(e, [
                { label: t('pullMerge'), onClick: () => a.pull('merge') },
                { label: t('pullRebase'), onClick: () => a.pull('rebase') },
                { label: t('pullFF'), onClick: () => a.pull('ff') }
              ])
            }
          >
            <Icon name="chevron" size={9} />
          </button>
        </div>
        <div className="tb-split">
          <button className="tb-btn" disabled={!!busy} onClick={() => a.push()} title={t('tipPush')}>
            <Icon name="push" />
            <span>Push{st.ahead ? <b className="badge">{st.ahead}</b> : null}</span>
          </button>
          <button
            className="tb-caret"
            onClick={(e) =>
              dropdown(e, [
                { label: 'Push', onClick: () => a.push() },
                { label: t('forcePush'), danger: true, onClick: () => a.push(true) },
                { label: t('pushTags'), onClick: () => run('Push tags', ['push', '--tags']) }
              ])
            }
          >
            <Icon name="chevron" size={9} />
          </button>
        </div>
        <div className="tb-sep" />
        <button className="tb-btn" onClick={() => a.createBranch()} title={t('tipBranch')}>
          <Icon name="branch" />
          <span>Branch</span>
        </button>
        <button className="tb-btn" onClick={() => a.stash()} title={t('tipStash')}>
          <Icon name="stash" />
          <span>Stash</span>
        </button>
        <button className="tb-btn" onClick={() => run('Stash pop', ['stash', 'pop'])} disabled={!snap.stashes.length} title={t('tipPop')}>
          <Icon name="pop" />
          <span>Pop</span>
        </button>
        <div className="tb-sep" />
        <button className={`tb-btn${termOpen ? ' active' : ''}`} onClick={toggleTerm} title={t('tipTerminal')}>
          <Icon name="terminal" />
          <span>Terminal</span>
        </button>
        <button
          className="tb-btn claude"
          title={t('askClaudeTip')}
          onClick={async () => {
            const v = await ui.prompt({ title: t('askClaude'), fields: [{ name: 'q', label: t('prompt'), type: 'textarea' }], okLabel: t('send') })
            const q = String(v?.q ?? '').trim()
            if (q) sendToClaude(q)
          }}
        >
          <Icon name="claude" />
          <span>Claude</span>
        </button>
      </div>
      <div className="tb-right">
        {(busy || progress) && (
          <span className="busy" title={progress ?? undefined}>
            <span className="spinner" />
            {busy}
            {progress && <span className="busy-progress">{progress}</span>}
          </span>
        )}
        <NextStepButton />
      </div>
      {ghClone && <CloneGitHub onOpen={onSwitch} onClose={() => setGhClone(false)} />}
    </div>
  )
}
