import { useRef } from 'react'
import { useCommit } from '../commit'
import { t } from '../i18n'
import { useRepo } from '../repo'
import { Icon } from './Icon'

/** Commit straight from the graph's WIP row: type, Enter. Nothing staged = stage everything. */
export function WipComposer() {
  const { snap } = useRepo()
  const { draft, setDraft, commit, generate } = useCommit()
  const input = useRef<HTMLInputElement>(null)
  const staged = snap.status.staged.length
  const all = staged + snap.status.unstaged.length
  const go = (stageAll: boolean): void => {
    commit(stageAll || staged === 0)
  }
  return (
    <div
      className="wip-compose"
      onClick={(e) => {
        e.stopPropagation()
        // clicking anywhere on the row (not a button) puts the cursor in the message box
        if (!(e.target as HTMLElement).closest('button')) input.current?.focus()
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <input
        ref={input}
        className="wip-input"
        placeholder={staged ? t('wipPlaceholderStaged', { n: staged }) : t('wipPlaceholderAll', { n: all })}
        value={draft.subject}
        onChange={(e) => setDraft({ subject: e.target.value })}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') go(e.shiftKey)
          if (e.key === 'Escape') input.current?.blur()
        }}
      />
      <button className="small-btn claude" title={t('writeMessageTip')} disabled={draft.generating} onClick={generate}>
        <Icon name="claude" size={11} /> {draft.generating ? '…' : ''}
      </button>
      <button className="small-btn primary" disabled={!draft.subject.trim()} onClick={() => go(false)}>
        {staged ? t('commitN', { n: staged }) : t('commitAllN', { n: all })}
      </button>
    </div>
  )
}
