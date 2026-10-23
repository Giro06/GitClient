import { useEffect, useState } from 'react'
import type { ActivityEntry } from '../../../shared/types'
import { api } from '../api'
import { t } from '../i18n'
import { Icon } from './Icon'

const quote = (a: string): string => (/^[\w./:@=+-]+$/.test(a) ? a : `"${a.replace(/"/g, '\\"')}"`)

/** What the app ran: every git command that changed something or talked to a remote, newest first. */
export function ActivityList({ repo }: { repo: string }) {
  const [list, setList] = useState<ActivityEntry[]>([])
  const [all, setAll] = useState(false)
  const [open, setOpen] = useState<number | null>(null)
  useEffect(() => {
    api.activity().then(setList)
    return api.onActivity((e) => setList((l) => [...l.slice(-499), e]))
  }, [])
  const shown = list.filter((e) => all || e.repo === repo).reverse()
  return (
    <div className="activity">
      <div className="activity-head">
        <label className="chk">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> {t('activityAllRepos')}
        </label>
        <span className="muted small">{t('activityHint')}</span>
      </div>
      <div className="activity-list">
        {!shown.length && <div className="muted pad">{t('activityEmpty')}</div>}
        {shown.map((e) => (
          <div key={e.id} className={`act-row${e.ok ? '' : ' fail'}`} onClick={() => !e.ok && setOpen(open === e.id ? null : e.id)}>
            <span className="act-time">{new Date(e.at).toLocaleTimeString()}</span>
            <Icon name={e.ok ? 'check' : 'warn'} size={12} />
            <code className="act-cmd">git {e.args.map(quote).join(' ')}</code>
            {all && <span className="muted small">{e.repo.split(/[\\/]/).pop()}</span>}
            <span className="muted small act-ms">{e.ms < 1000 ? `${e.ms} ms` : `${(e.ms / 1000).toFixed(1)} s`}</span>
            {!e.ok && open === e.id && <pre className="act-err">{e.err}</pre>}
          </div>
        ))}
      </div>
    </div>
  )
}
