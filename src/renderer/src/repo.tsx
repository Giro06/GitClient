// Repo state + every git action the UI can trigger. Components read it via useRepo().
import { createContext, useContext } from 'react'
import type { DiffSource, GitResult, GraphFilter, Ref, RebaseStep, RepoSnapshot, Stash } from '../../shared/types'
import { api } from './api'
import { trunkName } from './branches'
import { sendToClaude } from './bridge'
import { shortHash } from './format'
import { useUi } from './ui'
import { setPref } from './prefs'
import { t } from './i18n'

export interface FileViewState {
  path: string
  tab: 'history' | 'blame'
  rev?: string // blame at this commit; default = working tree
}

export type Selection =
  | { kind: 'wip' }
  | { kind: 'commit'; hash: string }
  | { kind: 'multi'; hashes: string[] } // graph order, newest first
  | { kind: 'compare'; hash: string } // commit vs working directory
  | null

export interface RebasePlan {
  onto: string
  branch: string
}

export interface Layout {
  sidebar: boolean
  right: boolean
  columns: { author: boolean; date: boolean; sha: boolean }
}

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
  refresh(): Promise<unknown>
  busy: string | null
  /** git's latest progress line for a running fetch/pull/push of this repo. */
  progress: string | null
  run(label: string, args: string[], opts?: { input?: string; quiet?: boolean }): Promise<GitResult>
  track(label: string, fn: () => Promise<GitResult>): Promise<GitResult>
  reportError(label: string, raw: string): void
  discard(label: string, untracked: string[], fn: () => Promise<void>): Promise<void>
  undo: { undo(): Promise<void>; redo(): Promise<void>; canUndo: string | null; canRedo: string | null }
  filter: GraphFilter
  setFilter(f: GraphFilter): void
  rebasePlan: RebasePlan | null
  openRebase(p: RebasePlan | null): void
  layout: Layout
  setLayout(l: Layout): void
  /** an open pull request exists for the checked-out branch */
  openPrForBranch: boolean
  /** open PRs of the GitHub remote; null when the repo is not on GitHub or not reachable */
  prs: import('../../shared/types').PullRequest[] | null
  /** Git LFS state; null until loaded */
  lfs: import('../../shared/types').LfsInfo | null
  /** open another repository (or worktree) in a tab */
  openRepo(path: string): void
  reloadLfs(): Promise<void>
  reloadPrs(): Promise<void>
  draft: import('./commit').Draft
  setDraft(patch: Partial<import('./commit').Draft>): void
  openPrDialog(branch: string): void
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

  /**
   * Run a git command; if local changes are in the way, offer GitKraken's "auto stash" and retry.
   * `what` names the operation in the stash message, e.g. checking out "feature".
   */
  const withAutoStash = async (label: string, args: string[], what: string): Promise<GitResult> => {
    const first = await run(label, args, { quiet: true })
    if (first.ok) return first
    if (!/would be overwritten|commit your changes or stash them|untracked working tree files would be/i.test(first.err)) {
      r.reportError(label, (first.err || first.out).trim())
      return first
    }
    const stashMsg = `Auto stash before ${what}`
    const ok = await ui.prompt({ title: t('autoStashQ'), message: t('autoStashMsg', { stash: stashMsg }), okLabel: t('stashAndContinue') })
    if (!ok) return first
    const st = await run('Stash', ['stash', 'push', '-u', '-m', stashMsg])
    if (!st.ok) return st
    return run(label, args)
  }

  const checkoutBranch = async (ref: Ref): Promise<void> => {
    const local = ref.kind === 'head' ? ref.name : ref.name.split('/').slice(1).join('/')
    const args =
      ref.kind === 'head' || snap.refs.some((x) => x.kind === 'head' && x.name === local) ? ['switch', local] : ['switch', '--track', ref.name]
    await withAutoStash(`Checkout ${local}`, args, `checking out "${local}"`)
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
    const sw = await withAutoStash(`Checkout ${target}`, ['switch', target], `checking out "${target}"`)
    if (sw.ok) await run(label, ['merge', '--no-edit', source])
  }

  /** Rebase `source` onto `target`, checking `source` out first if needed. */
  const rebaseOnto = async (source: string, target: string): Promise<void> => {
    if (source !== current) {
      const sw = await withAutoStash(`Checkout ${source}`, ['switch', source], `checking out "${source}"`)
      if (!sw.ok) return
    }
    await withAutoStash(t('rebaseOnto', { cur: source, onto: target }), ['rebase', target], `rebase of "${source}" onto "${target}"`)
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

  /** Discard a file row (an asset and its folded-in .meta go together). */
  const discardFile = async (f: import('../../shared/types').StatusFile): Promise<void> => {
    const rows = f.meta ? [f, f.meta] : [f]
    if (!(await ui.confirm(t('discardFileQ', { path: f.path }), t('undoHint'), true))) return
    const untracked = rows.filter((x) => x.state === '?').map((x) => x.path)
    const tracked = rows.filter((x) => x.state !== '?').map((x) => x.path)
    await r.discard(`Discard ${f.path}`, untracked, async () => {
      if (untracked.length) await run('Discard', ['clean', '-f', '--', ...untracked], { quiet: true })
      if (tracked.length) await run('Discard', ['restore', '--worktree', '--', ...tracked], { quiet: true })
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

  // ---------- GitKraken-parity actions ----------
  const localExists = (name: string): boolean => snap.refs.some((x) => x.kind === 'head' && x.name === name)
  const remoteBranchOf = (ref: Ref): string | null => {
    if (ref.upstream) return ref.upstream
    const twin = snap.refs.find((x) => x.kind === 'remote' && x.name.split('/').slice(1).join('/') === ref.name)
    return twin?.name ?? null
  }

  /** Pull for the checked-out branch; for others, fast-forward them from their upstream without checkout. */
  const pullBranch = async (ref: Ref): Promise<void> => {
    if (ref.name === current) {
      if (!snap.status.upstream) return ui.toast(t('noUpstream', { branch: current }), 'error')
      await withAutoStash('Pull', ['pull', '--ff', '--no-rebase'], `pull of "${current}"`)
      return
    }
    const up = remoteBranchOf(ref)
    if (!up) return ui.toast(t('noUpstream', { branch: ref.name }), 'error')
    const [remote, ...rest] = up.split('/')
    await run('Pull', ['fetch', remote, `${rest.join('/')}:refs/heads/${ref.name}`])
  }

  const pickRemote = async (title: string, extra: { name: string; label: string; value: string }[] = []): Promise<Record<string, string> | null> => {
    const rs = snap.remotes.length ? snap.remotes : (await api.git(r.repo, ['remote'])).out.split('\n').filter(Boolean)
    if (!rs.length) {
      ui.toast(t('noRemote'), 'error')
      return null
    }
    const v = await ui.prompt({
      title,
      fields: [{ name: 'remote', label: t('f_remote'), type: 'select', value: rs.includes('origin') ? 'origin' : rs[0], options: rs.map((x) => ({ value: x, label: x })) }, ...extra]
    })
    return v ? (Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x)])) as Record<string, string>) : null
  }

  const pushBranch = async (ref: Ref): Promise<void> => {
    if (ref.name === current) return push()
    const up = remoteBranchOf(ref)
    if (up) {
      const [remote, ...rest] = up.split('/')
      await run(`Push ${ref.name}`, ['push', remote, `${ref.name}:${rest.join('/')}`])
      return
    }
    const v = await pickRemote(t('m_push', { name: ref.name }))
    if (v) await run(`Push ${ref.name}`, ['push', '-u', v.remote, ref.name])
  }

  /** Track an existing remote branch, or publish the branch there and track it. */
  const setUpstream = async (ref: Ref): Promise<void> => {
    const v = await pickRemote(t('m_setUpstream'), [{ name: 'branch', label: t('f_remoteBranch'), value: ref.name }])
    if (!v) return
    const target = `${v.remote}/${v.branch || ref.name}`
    if (snap.refs.some((x) => x.kind === 'remote' && x.name === target)) await run(t('m_setUpstream'), ['branch', `--set-upstream-to=${target}`, ref.name])
    else await run(t('m_setUpstream'), ['push', '-u', v.remote, `${ref.name}:${v.branch || ref.name}`])
  }

  const fastForward = async (target: string, source: string): Promise<void> => {
    await run(t('m_ff', { a: target, b: source }), ['fetch', '.', `${source}:refs/heads/${target}`])
  }

  const deleteLocalAndRemote = async (ref: Ref, remoteRef: string): Promise<void> => {
    if (!(await ui.confirm(t('deleteBothQ', { a: ref.name, b: remoteRef }), undefined, true))) return
    const [remote, ...rest] = remoteRef.split('/')
    const res = await run(`Delete ${remoteRef}`, ['push', remote, '--delete', rest.join('/')])
    if (res.ok) await run(`Delete ${ref.name}`, ['branch', '-D', ref.name])
  }

  // Graph filtering (hide / solo), by full ref name.
  /** Hiding a local branch also hides its remote twin, otherwise the same commits stay visible through it. */
  const hideRef = (full: string, hidden: boolean): void => {
    const f = r.filter
    const ref = snap.refs.find((x) => x.fullName === full)
    const twin = ref?.kind === 'head' ? remoteBranchOf(ref) : null
    const names = [full, ...(twin ? [`refs/remotes/${twin}`] : [])]
    r.setFilter({ ...f, hidden: hidden ? [...new Set([...f.hidden, ...names])] : f.hidden.filter((x) => !names.includes(x)) })
  }
  const soloRef = (full: string, on: boolean): void => {
    const f = r.filter
    r.setFilter({ ...f, solo: on ? [...new Set([...f.solo, full])] : f.solo.filter((x) => x !== full) })
  }

  const createAnnotatedTag = async (hash: string): Promise<void> => {
    const v = await ui.prompt({
      title: t('m_annTagHere'),
      fields: [
        { name: 'name', label: t('tagName'), placeholder: 'v1.0.0' },
        { name: 'msg', label: t('f_message'), type: 'textarea' }
      ]
    })
    const name = String(v?.name ?? '').trim()
    if (!name) return
    await run(`Tag ${name}`, ['tag', '-a', name, '-m', String(v!.msg).trim() || name, hash])
  }

  /** Commits from HEAD back to `hash` can be rewritten when `hash` is a first-parent ancestor of HEAD and no merge follows it. */
  const rewritable = async (hash: string): Promise<boolean> => {
    if (!current) return false
    const fp = (await api.git(r.repo, ['rev-list', '--first-parent', 'HEAD'])).out.split('\n')
    if (!fp.includes(hash)) return false
    return !(await api.git(r.repo, ['rev-list', '--merges', `${hash}..HEAD`])).out.trim()
  }

  /** Rewrite history from `base` (exclusive): `edit` maps each replayed commit to its step. */
  const rewrite = async (label: string, base: string, edit: (steps: RebaseStep[]) => RebaseStep[]): Promise<GitResult> => {
    const commits = await api.rebaseTodo(r.repo, base)
    const steps = edit(commits.map((c) => ({ action: 'pick', hash: c.hash })))
    r.openRebase(null)
    const res = await withRebase(label, base, steps)
    return res
  }
  const withRebase = async (label: string, base: string, steps: RebaseStep[]): Promise<GitResult> => {
    const res = await r.track(label, () => api.rebaseInteractive(r.repo, base, steps))
    if (!res.ok) r.reportError(label, (res.err || res.out).trim())
    return res
  }
  const parentOf = async (hash: string): Promise<string | null> => {
    const p = await api.git(r.repo, ['rev-parse', '-q', '--verify', `${hash}^`])
    return p.ok ? p.out.trim() : null
  }

  const editMessage = async (hash: string): Promise<void> => {
    const full = (await api.git(r.repo, ['log', '-1', '--format=%B', hash])).out.trimEnd()
    const [summary, ...body] = full.split('\n')
    const v = await ui.prompt({
      title: t('m_editMsg'),
      fields: [
        { name: 'summary', label: t('f_summary'), value: summary },
        { name: 'body', label: t('f_description'), type: 'textarea', value: body.join('\n').trim() }
      ]
    })
    if (!v || !String(v.summary).trim()) return
    const msg = String(v.summary).trim() + (String(v.body).trim() ? `\n\n${String(v.body).trim()}` : '')
    if (hash === snap.status.head) {
      await run(t('m_editMsg'), ['commit', '--amend', '--only', '--allow-empty', '-F', '-'], { input: msg })
      return
    }
    if (!(await rewritable(hash))) return ui.toast(t('cantRewrite'), 'error')
    const base = await parentOf(hash)
    if (!base) return ui.toast(t('cantRewrite'), 'error')
    await rewrite(t('m_editMsg'), base, (steps) => steps.map((s) => (s.hash === hash ? { action: 'reword', hash, message: msg } : s)))
  }

  /** Squash `hashes` into the commit before the oldest of them (GitKraken "Squash commit(s)"). */
  const squash = async (hashes: string[]): Promise<void> => {
    const oldest = hashes[hashes.length - 1]
    const target = await parentOf(oldest)
    const base = target ? await parentOf(target) : null
    if (!target || !base || !(await rewritable(target))) return ui.toast(t('cantRewrite'), 'error')
    await rewrite(t('m_squash'), base, (steps) => steps.map((s) => (hashes.includes(s.hash) ? { ...s, action: 'squash' } : s)))
  }

  const drop = async (hashes: string[]): Promise<void> => {
    const oldest = hashes[hashes.length - 1]
    const base = await parentOf(oldest)
    if (!base || !(await rewritable(oldest))) return ui.toast(t('cantRewrite'), 'error')
    if (!(await ui.confirm(t('confirmDropQ', { n: hashes.length }), t('undoHint'), true))) return
    await rewrite(t('m_drop'), base, (steps) => steps.map((s) => (hashes.includes(s.hash) ? { ...s, action: 'drop' } : s)))
  }

  /** Cherry-pick in history order (oldest first). */
  const cherryPick = async (hashes: string[]): Promise<void> => {
    await withAutoStash(t('cherryPick'), ['cherry-pick', ...[...hashes].reverse()], `cherry pick of "${shortHash(hashes[0])}"`)
  }

  const rebaseCurrentOnto = async (hash: string): Promise<void> => {
    if (!current) return ui.toast(t('noRebaseDetached'), 'error')
    await withAutoStash(t('m_rebaseOntoCommit', { name: current }), ['rebase', hash], `rebase of "${current}"`)
  }

  const restoreFile = async (hash: string, path: string): Promise<void> => {
    await run(t('m_restoreFile'), ['checkout', hash, '--', path])
  }

  const editStashMessage = async (s: Stash): Promise<void> => {
    const v = await ui.prompt({ title: t('m_stashEdit'), fields: [{ name: 'msg', label: t('f_message'), value: s.message.replace(/^(WIP on|On) [^:]+: /, '') }] })
    const msg = String(v?.msg ?? '').trim()
    if (!msg) return
    // git ignores storing a commit that is already the top stash, so make a copy with the new message
    // (same tree and parents), store it, then drop the original (now one further down).
    const parents = (await api.git(r.repo, ['rev-list', '--parents', '-n1', s.hash])).out.trim().split(' ').slice(1)
    const copy = await api.git(r.repo, ['commit-tree', `${s.hash}^{tree}`, ...parents.flatMap((p) => ['-p', p]), '-m', msg])
    if (!copy.ok) return r.reportError(t('m_stashEdit'), copy.err.trim())
    const st = await run(t('m_stashEdit'), ['stash', 'store', '-m', msg, copy.out.trim()], { quiet: true })
    if (st.ok) await run(t('m_stashEdit'), ['stash', 'drop', `stash@{${s.index + 1}}`])
    else r.reportError(t('m_stashEdit'), st.err.trim())
  }

  const pushTag = async (ref: Ref): Promise<void> => {
    const remote = snap.remotes.includes('origin') ? 'origin' : snap.remotes[0]
    if (!remote) return ui.toast(t('noRemote'), 'error')
    await run(t('m_tagPush'), ['push', remote, ref.fullName])
  }
  const deleteTagRemote = async (ref: Ref, remote: string): Promise<void> => {
    if (await ui.confirm(t('deleteTagRemoteQ', { name: ref.name, remote }), undefined, true)) await run(t('m_tagDeleteRemote', { name: ref.name, remote }), ['push', remote, '--delete', ref.fullName])
  }

  const addRemote = async (): Promise<void> => {
    const v = await ui.prompt({ title: t('m_addRemote'), fields: [{ name: 'name', label: t('f_name'), value: snap.remotes.length ? '' : 'origin' }, { name: 'url', label: t('f_url') }] })
    const name = String(v?.name ?? '').trim()
    const url = String(v?.url ?? '').trim()
    if (name && url) {
      const res = await run(t('m_addRemote'), ['remote', 'add', name, url])
      if (res.ok) await run(`Fetch ${name}`, ['fetch', name], { quiet: true })
    }
  }
  const editRemote = async (name: string): Promise<void> => {
    const url = (await api.git(r.repo, ['remote', 'get-url', name])).out.trim()
    const v = await ui.prompt({ title: t('m_editRemote', { name }), fields: [{ name: 'name', label: t('f_name'), value: name }, { name: 'url', label: t('f_url'), value: url }] })
    if (!v) return
    const newName = String(v.name).trim()
    const newUrl = String(v.url).trim()
    if (newUrl && newUrl !== url) await run(t('m_editRemote', { name }), ['remote', 'set-url', name, newUrl])
    if (newName && newName !== name) await run(t('m_editRemote', { name }), ['remote', 'rename', name, newName])
  }
  const removeRemote = async (name: string): Promise<void> => {
    if (await ui.confirm(t('removeRemoteQ', { name }), undefined, true)) await run(t('m_removeRemote', { name }), ['remote', 'remove', name])
  }

  /** Check out a PR: same-repo PRs get a tracking branch, forks a local pr/<n> branch from refs/pull. */
  const checkoutPr = async (pr: import('../../shared/types').PullRequest): Promise<void> => {
    const remote = snap.remotes.includes('origin') ? 'origin' : snap.remotes[0]
    const sameRepo = !pr.headRepo || snap.identity.remoteUrl?.toLowerCase().includes(pr.headRepo.toLowerCase())
    if (sameRepo) {
      if (localExists(pr.head)) return void (await withAutoStash(`Checkout ${pr.head}`, ['switch', pr.head], `checking out "${pr.head}"`))
      const f = await run(`Fetch ${pr.head}`, ['fetch', remote, pr.head], { quiet: true })
      if (!f.ok) return r.reportError('Fetch', f.err.trim())
      await withAutoStash(`Checkout ${pr.head}`, ['switch', '--track', `${remote}/${pr.head}`], `checking out "${pr.head}"`)
      return
    }
    const local = `pr/${pr.number}`
    const f = await run(`Fetch PR #${pr.number}`, ['fetch', remote, `pull/${pr.number}/head:${local}`], { quiet: true })
    if (!f.ok && !localExists(local)) return r.reportError('Fetch', f.err.trim())
    await withAutoStash(`Checkout ${local}`, ['switch', local], `checking out "${local}"`)
  }

  // ---------- Git LFS ----------
  const lfsRun = async (label: string, args: string[]): Promise<GitResult> => {
    const res = await run(label, ['lfs', ...args])
    await r.reloadLfs()
    return res
  }
  const lfsTrack = (pattern: string): Promise<GitResult> => lfsRun(t('lfsTrack', { p: pattern }), ['track', pattern])
  const lfsUntrack = (pattern: string): Promise<GitResult> => lfsRun(t('lfsUntrack', { p: pattern }), ['untrack', pattern])
  const lfsLock = (path: string): Promise<GitResult> => lfsRun(t('lfsLock'), ['lock', path])
  const lfsUnlock = async (path: string, force = false): Promise<void> => {
    if (force && !(await ui.confirm(t('lfsForceUnlockQ', { path }), undefined, true))) return
    await lfsRun(t('lfsUnlock'), ['unlock', path, ...(force ? ['--force'] : [])])
  }
  const lfsPull = (): Promise<GitResult> => lfsRun(t('lfsPull'), ['pull'])

  // ---------- worktrees ----------
  /** New worktree next to the repo folder, on a new or existing branch; optionally opened (with Claude Code). */
  const addWorktree = async (branch?: string): Promise<void> => {
    const repoDir = r.repo.replace(/[\\/]+$/, '')
    const parent = repoDir.slice(0, Math.max(repoDir.lastIndexOf('/'), repoDir.lastIndexOf('\\')))
    const name = repoDir.slice(parent.length + 1)
    const v = await ui.prompt({
      title: t('wtAdd'),
      fields: [
        { name: 'branch', label: t('wtBranch'), value: branch ?? '', placeholder: 'agent/task-1' },
        { name: 'path', label: t('wtPath'), value: branch ? `${parent}/${name}-${branch.replace(/[\\/]/g, '-')}` : '', placeholder: `${parent}/${name}-…` },
        { name: 'claude', label: t('wtOpenClaude'), type: 'checkbox', value: 'true' }
      ],
      okLabel: t('create')
    })
    const b = String(v?.branch ?? '').trim()
    if (!b) return
    const path = String(v!.path).trim() || `${parent}/${name}-${b.replace(/[\\/]/g, '-')}`
    const args = localExists(b) ? ['worktree', 'add', path, b] : ['worktree', 'add', '-b', b, path]
    const res = await run(t('wtAdd'), args)
    if (!res.ok) return
    if (v!.claude) setPref(`repo:${path}`, { termOpen: true, termHeight: 320 })
    r.openRepo(path)
  }
  const removeWorktree = async (w: import('../../shared/types').Worktree): Promise<void> => {
    if (!(await ui.confirm(t('wtRemoveQ', { path: w.path }), w.dirty ? t('wtDirty', { n: w.dirty }) : undefined, true))) return
    await run(t('wtRemove'), ['worktree', 'remove', ...(w.dirty ? ['--force'] : []), w.path])
  }
  const openWorktreeWithClaude = (path: string): void => {
    setPref(`repo:${path}`, { termOpen: true, termHeight: 320 })
    r.openRepo(path)
  }

  const stageAll = (): Promise<GitResult> => run('Stage', ['add', '-A'])
  const unstageAll = (): Promise<GitResult> =>
    snap.status.head ? run('Unstage', ['reset', '-q']) : run('Unstage', ['rm', '--cached', '-r', '-q', '.'])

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
    withAutoStash,
    pullBranch,
    pushBranch,
    setUpstream,
    fastForward,
    deleteLocalAndRemote,
    withRebase,
    remoteBranchOf,
    localExists,
    hideRef,
    soloRef,
    createAnnotatedTag,
    editMessage,
    squash,
    drop,
    cherryPick,
    rebaseCurrentOnto,
    restoreFile,
    editStashMessage,
    pushTag,
    deleteTagRemote,
    addRemote,
    editRemote,
    removeRemote,
    stageAll,
    unstageAll,
    checkoutPr,
    addWorktree,
    removeWorktree,
    openWorktreeWithClaude,
    lfsTrack,
    lfsUntrack,
    lfsLock,
    lfsUnlock,
    lfsPull,
    commitMessage: (): Promise<GitResult> => api.claudeCommitMessage(r.repo)
  }
}
