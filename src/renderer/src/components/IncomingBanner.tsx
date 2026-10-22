import { sendToClaude } from '../bridge'
import { t } from '../i18n'
import { useActions, useRepo } from '../repo'
import { Icon } from './Icon'

export interface Incoming {
  upstream: string
  count: number
  authors: string[]
}

/** "3 new commits on origin/main" after a background fetch, with the obvious actions. */
export function IncomingBanner({ incoming, onClose }: { incoming: Incoming; onClose(): void }) {
  const { snap, select } = useRepo()
  const a = useActions()
  const target = snap.refs.find((r) => r.kind === 'remote' && r.name === incoming.upstream)
  return (
    <div className="incoming">
      <Icon name="pull" size={14} />
      <span>
        {t('incomingText', { n: incoming.count, upstream: incoming.upstream })}
        {incoming.authors.length > 0 && <span className="muted"> · {incoming.authors.slice(0, 3).join(', ')}{incoming.authors.length > 3 ? '…' : ''}</span>}
      </span>
      <div className="incoming-actions">
        {target && <button className="small-btn" onClick={() => select({ kind: 'commit', hash: target.hash })}>{t('incomingShow')}</button>}
        <button className="small-btn claude" onClick={() => sendToClaude(`Summarize the ${incoming.count} incoming commits on ${incoming.upstream} that I don't have yet (\`git log --stat HEAD..${incoming.upstream}\`). What changed and does anything affect my local work?`)}>
          <Icon name="claude" size={11} /> {t('incomingSummary')}
        </button>
        <button
          className="small-btn primary"
          onClick={() => {
            onClose()
            a.pull()
          }}
        >
          {t('ns_pull', { n: incoming.count })}
        </button>
        <button className="icon-btn" title={t('close')} onClick={onClose}>
          <Icon name="close" size={12} />
        </button>
      </div>
    </div>
  )
}
