import { parseGitHubRemote } from '../../../shared/github-url'
import { t } from '../i18n'
import { nextStep } from '../nextStep'
import { useActions, useRepo } from '../repo'
import { Icon } from './Icon'

/** One prominent button for the most likely next action (GitKraken spreads these over menus). */
export function NextStepButton() {
  const r = useRepo()
  const a = useActions()
  const { snap, select, openMerge, run, busy } = r
  const st = snap.status
  const gh = snap.identity.remoteUrl ? parseGitHubRemote(snap.identity.remoteUrl) : null
  const step = nextStep(st, { hasRemote: snap.remotes.length > 0, onTrunk: st.branch === a.trunk, github: !!gh, hasOpenPr: r.openPrForBranch })

  const focusCommit = (): void => {
    select({ kind: 'wip' })
    setTimeout(() => document.querySelector<HTMLInputElement>('.tab-page:not([style*="none"]) .commit-subject')?.focus(), 60)
  }

  let label = ''
  let icon = 'check'
  let tone = 'go'
  let onClick: (() => void) | null = null
  switch (step.kind) {
    case 'resolve':
      label = t('ns_resolve', { n: step.n })
      icon = 'warn'
      tone = 'warn'
      onClick = () => {
        select({ kind: 'wip' })
        openMerge(st.conflicted[0].path)
      }
      break
    case 'continue':
      label = t('ns_continue', { op: step.op })
      icon = 'check'
      onClick = () => run(t('ns_continue', { op: step.op }), step.op === 'merge' ? ['commit', '--no-edit'] : ['-c', 'core.editor=true', step.op, '--continue'])
      break
    case 'commit':
      label = t('ns_commit', { n: step.n })
      icon = 'check'
      onClick = focusCommit
      break
    case 'commitAll':
      label = t('ns_commitAll', { n: step.n })
      icon = 'plus'
      onClick = focusCommit
      break
    case 'publish':
      label = t('ns_publish', { branch: step.branch })
      icon = 'push'
      onClick = () => a.push()
      break
    case 'sync':
      label = t('ns_sync', { ahead: step.ahead, behind: step.behind })
      icon = 'refresh'
      onClick = async () => {
        await a.pull()
        await a.push()
      }
      break
    case 'pull':
      label = t('ns_pull', { n: step.behind })
      icon = 'pull'
      onClick = () => a.pull()
      break
    case 'push':
      label = t('ns_push', { n: step.ahead })
      icon = 'push'
      onClick = () => a.push()
      break
    case 'openPr':
      label = t('ns_openPr')
      icon = 'branch'
      onClick = () => r.openPrDialog(step.branch)
      break
    case 'detached':
      label = t('ns_detached')
      icon = 'branch'
      tone = 'warn'
      onClick = () => a.createBranch()
      break
    case 'upToDate':
      label = t('ns_upToDate')
      tone = 'idle'
      break
  }
  return (
    <button className={`next-step ${tone}`} data-step={step.kind} disabled={!onClick || !!busy} onClick={() => onClick?.()} title={t('ns_tip')}>
      <Icon name={icon} size={14} />
      <span>{label}</span>
    </button>
  )
}
