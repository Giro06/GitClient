// Repo state + every git action the UI can trigger. Components read it via useRepo().
import { createContext, useContext } from 'react'
import type { DiffSource, GitResult, Ref, RepoSnapshot } from '../../shared/types'
import { api } from './api'
import { trunkName } from './branches'
import { sendToClaude } from './bridge'
import { shortHash } from './format'
import { useUi } from './ui'
import { t } from './i18n'

export interface FileViewState {
  path: string
  tab: 'history' | 'blame'
  rev?: string // blame at this commit; default = working tree
}

export type Selection = { kind: 'wip' } | { kind: 'commit'; hash: string } | null

export interface RepoCtx {
  repo: string
  snap: RepoSnapshot
  active: boolean // tab is visible
  selection: Selection
  select(s: Selection): void
  diff: DiffSource | null
  openDiff(d: DiffSource | null): void
  mergeFile: string | null
  openMerge(path: string | null): void
  fileView: FileViewState | null
  openFile(path: string | null, tab?: 'history' | 'blame', rev?: string): void
  refresh(): Promise<void>
  busy: string | null
  run(label: string, args: string[], opts?: { input?: string; quiet?: boolean }): Promise<GitResult>
  reportError(label: string, raw: string): void
  discard(label: string, untracked: string[], fn: () => Promise<void>): Promise<void>
  undo: { undo(): Promise<void>; redo(): Promise<void>; canUndo: string | null; canRedo: string | null }
}

export const RepoContext = createContext<RepoCtx>(null as unknown as RepoCtx)
export const useRepo = (): RepoCtx => useContext(RepoContext)

/** High-level actions shared by toolbar, sidebar, graph and panels. */
export function useActions() {
  const r = useRepo()
  const ui = useUi()
  const { snap, run } = r
  const current = snap.status.branch
  const trunk = trunkName(snap.refs, current)
  const remotes = (): string[] => snap.remotes

  const checkoutBranch = async (ref: Ref): Promise<void> => {
    if (ref.kind === 'head') {
      await run(`Checkout ${ref.name}`, ['switch', ref.name])
      return
    }
    const local = ref.name.split('/').slice(1).join('/')
    if (snap.refs.some((x) => x.kind === 'head' && x.name === local)) {
      await run(`Checkout ${local}`, ['switch', local])
    } else {
      await run(`Checkout ${local}`, ['switch', '--track', ref.name])
    }
  }

  const createBranch = async (start?: string): Promise<void> => {
    const v = await ui.prompt({
      title: start ? t('branchFrom', { hash: shortHash(start) }) : t('newBranch'),
      fields: [
        { name: 'name', label: t('branchName'), placeholder: 'feature/...' },
        { name: 'checkout', label: t('checkoutAfter'), type: 'checkbox', value: 'true' }
      ],
      okLabel: t('create')
    })
    const name = String(v?.name ?? '').trim()
    if (!name) return
    if (v!.checkout) await run(`Branch ${name}`, ['switch', '-c', name, ...(start ? [start] : [])])
    else await run(`Branch ${name}`, ['branch', name, ...(start ? [start] : [])])
  }

  const deleteBranch = async (ref: Ref): Promise<void> => {
    if (ref.kind === 'remote') {
      const [remote, ...rest] = ref.name.split('/')
      if (await ui.confirm(t('deleteRemoteQ', { name: ref.name }), t('deleteRemoteMsg'), true))
        await run(`Delete ${ref.name}`, ['push', remote, '--delete', rest.join('/')])
      return
    }
    if (!(await ui.confirm(t('deleteQ', { name: ref.name }), undefined, true))) return
    const res = await run(`Delete ${ref.name}`, ['branch', '-d', ref.name], { quiet: true })
    if (!res.ok && /not fully merged/.test(res.err)) {
      if (await ui.confirm(t('notMerged', { name: ref.name }), t('deleteAnyway'), true))
        await run(`Delete ${ref.name}`, ['branch', '-D', ref.name])
    } else if (!res.ok) r.reportError('Delete', res.err.trim())
  }

  const renameBranch = async (ref: Ref): Promise<void> => {
    const v = await ui.prompt({ title: t('renameBranch'), fields: [{ name: 'name', label: t('newName'), value: ref.name }] })
    const name = String(v?.name ?? '').trim()
    if (name && name !== ref.name) await run('Rename', ['branch', '-m', ref.name, name])
  }

  const merge = async (target: string): Promise<void> => {
    if (!current) return ui.toast(t('noMergeDetached'), 'error')
    await run(`Merge ${target} → ${current}`, ['merge', '--no-edit', target])
  }

  const rebase = async (onto: string): Promise<void> => {
    if (!current) return ui.toast(t('noRebaseDetached'), 'error')
    if (await ui.confirm(t('rebaseQ', { cur: current, onto }))) await run(`Rebase onto ${onto}`, ['rebase', onto])
  }

  /** Drag & drop: source branch dropped onto target branch. */
  /**
   * Merge `source` into `target`, GitKraken-style, from wherever you are:
   * target checked out -> plain merge; target behind source -> fast-forward without checking it out;
   * otherwise check target out and merge there.
   */
  const mergeInto = async (source: string, target: string): Promise<void> => {
    const label = t('mergeInto', { src: source, dst: target })
    if (target === current) {
      await run(label, ['merge', '--no-edit', source])
      return
    }
    const isLocal = snap.refs.some((x) => x.kind === 'head' && x.name === target)
    const ff = isLocal && (await api.git(r.repo, ['merge-base', '--is-ancestor', `refs/heads/${target}`, source])).ok
    if (ff) {
      const res = await run(label, ['fetch', '.', `${source}:refs/heads/${target}`], { quiet: true })
      if (res.ok) ui.toast(t('fastForwarded', { dst: target, src: source }), 'success')
      else r.reportError(label, (res.err || res.out).trim())
      return
    }
    const sw = await run(`Checkout ${target}`, ['switch', target])
    if (sw.ok) await run(label, ['merge', '--no-edit', source])
  }

  /** Rebase `source` onto `target`, checking `source` out first if needed. */
  const rebaseOnto = async (source: string, target: string): Promise<void> => {
    if (source !== current) {
      const sw = await run(`Checkout ${source}`, ['switch', source])
      if (!sw.ok) return
    }
    await run(t('rebaseOnto', { cur: source, onto: target }), ['rebase', target])
  }

  const dropBranch = (e: { clientX: number; clientY: number }, source: string, target: string): void => {
    if (source === target) return
    ui.menu(e, [
      { label: t('mergeInto', { src: source, dst: target }), onClick: () => mergeInto(source, target) },
      { label: t('rebaseOnto', { cur: source, onto: target }), onClick: () => rebaseOnto(source, target) }
    ])
  }

  const fetch = (): Promise<GitResult> => run('Fetch', ['fetch', '--all', '--prune', '--tags'])

  const pull = async (mode: 'ff' | 'rebase' | 'merge' = 'merge'): Promise<void> => {
    if (!snap.status.upstream) return ui.toast(t('noUpstream', { branch: current ?? 'HEAD' }), 'error')
    const flag = mode === 'ff' ? '--ff-only' : mode === 'rebase' ? '--rebase' : '--no-rebase'
    await run('Pull', ['pull', flag])
  }

  const push = async (force = false): Promise<void> => {
    if (!current) return ui.toast(t('noPushDetached'), 'error')
    if (!snap.status.upstream) {
      // The snapshot can lag a `git remote add` made a moment ago in a terminal; ask git directly.
      const rs = snap.remotes.length ? snap.remotes : (await api.git(r.repo, ['remote'])).out.split('\n').filter(Boolean)
      if (!rs.length) return ui.toast(t('noRemote'), 'error')
      let remote = rs.includes('origin') ? 'origin' : rs[0]
      if (rs.length > 1) {
        const v = await ui.prompt({
          title: `${current} push`,
          fields: [{ name: 'remote', label: 'Remote', type: 'select', value: remote, options: rs.map((x) => ({ value: x, label: x })) }]
        })
        if (!v) return
        remote = String(v.remote)
      }
      await run('Push', ['push', '-u', remote, current])
      return
    }
    if (force) {
      if (await ui.confirm(t('forcePushQ'), t('forcePushMsg', { branch: current }), true))
        await run('Force push', ['push', '--force-with-lease'])
      return
    }
    const res = await run('Push', ['push'], { quiet: true })
    if (!res.ok) {
      if (/rejected|non-fast-forward|fetch first/.test(res.err)) {
        ui.menu({ clientX: window.innerWidth / 2 - 120, clientY: 60 }, [
          { label: t('pushRejected') },
          { separator: true },
          { label: t('pullRebaseThenPush'), onClick: async () => (await run('Pull', ['pull', '--rebase'])).ok && run('Push', ['push']) },
          { label: t('forcePush'), danger: true, onClick: () => run('Force push', ['push', '--force-with-lease']) }
        ])
      } else r.reportError('Push', res.err.trim() || t('pushFailed'))
    }
  }

  const stash = async (): Promise<void> => {
    const v = await ui.prompt({
      title: 'Stash',
      fields: [
        { name: 'msg', label: t('stashMsg') },
        { name: 'untracked', label: t('includeUntracked'), type: 'checkbox', value: 'true' }
      ],
      okLabel: 'Stash'
    })
    if (!v) return
    const args = ['stash', 'push']
    if (v.untracked) args.push('-u')
    if (String(v.msg).trim()) args.push('-m', String(v.msg).trim())
    await run('Stash', args)
  }

  const createTag = async (hash: string): Promise<void> => {
    const v = await ui.prompt({
      title: t('tagFor', { hash: shortHash(hash) }),
      fields: [
        { name: 'name', label: t('tagName'), placeholder: 'v1.0.0' },
        { name: 'msg', label: t('tagMsg') }
      ]
    })
    const name = String(v?.name ?? '').trim()
    if (!name) return
    const msg = String(v!.msg).trim()
    await run(`Tag ${name}`, msg ? ['tag', '-a', name, '-m', msg, hash] : ['tag', name, hash])
  }

  const reset = async (hash: string, mode: 'soft' | 'mixed' | 'hard'): Promise<void> => {
    const ok = await ui.confirm(
      t('resetQ', { cur: current ?? 'HEAD', hash: shortHash(hash), mode }),
      mode === 'hard' ? t('resetHardMsg') : undefined,
      mode === 'hard'
    )
    if (ok) await run(`Reset ${mode}`, ['reset', `--${mode}`, hash])
  }

  const discardFile = async (path: string, untracked: boolean): Promise<void> => {
    if (!(await ui.confirm(t('discardFileQ', { path }), t('undoHint'), true))) return
    await r.discard(`Discard ${path}`, untracked ? [path] : [], async () => {
      if (untracked) await run('Discard', ['clean', '-f', '--', path], { quiet: true })
      else await run('Discard', ['restore', '--worktree', '--', path], { quiet: true })
    })
  }

  const discardAll = async (): Promise<void> => {
    if (!(await ui.confirm(t('discardAllQ'), t('undoHint'), true))) return
    const untracked = snap.status.unstaged.filter((f) => f.state === '?').map((f) => f.path)
    await r.discard('Discard all', untracked, async () => {
      await run('Discard all', ['reset', '--hard', '-q'], { quiet: true })
      await run('Discard all', ['clean', '-fd'], { quiet: true })
    })
  }

  const askClaudeCommit = (hash: string): void =>
    sendToClaude(`Explain what commit ${hash} does and why. Use \`git show ${hash}\`. Point out anything risky.`)
  const reviewClaudeCommit = (hash: string): void =>
    sendToClaude(`Review commit ${hash} (\`git show ${hash}\`) for bugs, edge cases and style problems. Be concise.`)
  const compareClaude = (other: string): void =>
    sendToClaude(`Summarize the differences between ${current ?? 'HEAD'} and ${other} (\`git log --oneline ${current ?? 'HEAD'}...${other}\` and \`git diff ${current ?? 'HEAD'}...${other} --stat\`). What would merging bring in?`)

  return {
    current,
    trunk,
    remotes,
    checkoutBranch,
    createBranch,
    deleteBranch,
    renameBranch,
    merge,
    mergeInto,
    rebase,
    rebaseOnto,
    dropBranch,
    fetch,
    pull,
    push,
    stash,
    createTag,
    reset,
    discardFile,
    discardAll,
    askClaudeCommit,
    reviewClaudeCommit,
    compareClaude,
    commitMessage: (): Promise<GitResult> => api.claudeCommitMessage(r.repo)
  }
}
