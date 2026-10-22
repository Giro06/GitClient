// The commit draft (summary, description, amend) is shared by the right panel and the inline composer on
// the graph's WIP row, so typing in one shows in the other.
import { api } from './api'
import { t } from './i18n'
import { useActions, useRepo } from './repo'
import { useUi } from './ui'

export interface Draft {
  subject: string
  body: string
  amend: boolean
  generating: boolean
}

export const emptyDraft = (repo: string): Draft => ({ subject: sessionStorage.getItem(`msg:${repo}`) ?? '', body: '', amend: false, generating: false })

export function useCommit() {
  const { repo, snap, run, openDiff, draft, setDraft } = useRepo()
  const a = useActions()
  const ui = useUi()
  const st = snap.status

  /** Commit what is staged; with `stageAll` (⌘⇧⏎, or nothing staged from the graph) stage everything first. */
  const commit = async (stageAll = false): Promise<boolean> => {
    const msg = draft.subject.trim() + (draft.body.trim() ? `\n\n${draft.body.trim()}` : '')
    if (!msg.trim()) {
      ui.toast(t('emptyMessage'), 'error')
      return false
    }
    if (stageAll) await run('Stage', ['add', '-A'], { quiet: true })
    if (!stageAll && !st.staged.length && !draft.amend) {
      ui.toast(t('nothingStaged'), 'error')
      return false
    }
    const args = ['commit', '-F', '-']
    if (draft.amend) args.push('--amend')
    const r = await run(draft.amend ? 'Amend' : 'Commit', args, { input: msg })
    if (r.ok) {
      setDraft({ subject: '', body: '', amend: false })
      openDiff(null)
    }
    return r.ok
  }

  /** Claude writes the message from the staged diff (stages everything first when nothing is staged). */
  const generate = async (): Promise<void> => {
    if (!st.staged.length) {
      if (!st.unstaged.length) return ui.toast(t('stageFirst'), 'error')
      await run('Stage', ['add', '-A'], { quiet: true })
    }
    setDraft({ generating: true })
    const r = await a.commitMessage()
    setDraft({ generating: false })
    if (!r.ok) return ui.toast(r.err.trim() || t('claudeFailed'), 'error')
    const [s, ...b] = r.out.replace(/^```\w*\n?|\n?```$/g, '').trim().split('\n')
    setDraft({ subject: s.trim(), body: b.join('\n').trim() })
  }

  const toggleAmend = async (on: boolean): Promise<void> => {
    setDraft({ amend: on })
    if (on && !draft.subject.trim() && st.head) {
      const r = await api.git(repo, ['log', '-1', '--format=%B'])
      const [s, ...b] = r.out.trimEnd().split('\n')
      setDraft({ subject: s, body: b.join('\n').trim() })
    }
  }

  return { draft, setDraft, commit, generate, toggleAmend }
}
