// Every context menu, with GitKraken's items and wording (docs/PARITY.md). Kept in one place so the
// parity E2E test, the sidebar, the graph pills and graph rows all agree.
import type { Commit, Ref, Stash } from '../../shared/types'
import { api } from './api'
import { t } from './i18n'
import { useActions, useRepo } from './repo'
import { MenuItem, useUi } from './ui'
import { matchesPattern } from './unity'

const SEP: MenuItem = { separator: true }

function tidy(items: MenuItem[]): MenuItem[] {
  // drop leading/trailing/double separators
  const out: MenuItem[] = []
  for (const it of items) {
    if (it.separator && (!out.length || out[out.length - 1].separator)) continue
    out.push(it)
  }
  while (out.length && out[out.length - 1].separator) out.pop()
  return out
}

export function useMenus() {
  const r = useRepo()
  const a = useActions()
  const ui = useUi()
  const { snap, run, select, filter } = r
  const cur = a.current
  const copy = (s: string): Promise<void> => navigator.clipboard.writeText(s)

  const hideItems = (ref: Ref): MenuItem[] => {
    const hidden = filter.hidden.includes(ref.fullName)
    const solo = filter.solo.includes(ref.fullName)
    return [
      hidden ? { label: t('m_show'), onClick: () => a.hideRef(ref.fullName, false) } : { label: t('m_hide'), onClick: () => a.hideRef(ref.fullName, true) },
      solo ? { label: t('m_stopSolo'), onClick: () => a.soloRef(ref.fullName, false) } : { label: t('m_solo'), onClick: () => a.soloRef(ref.fullName, true) }
    ]
  }

  const isAncestor = (anc: string, desc: string): Promise<boolean> =>
    api.git(r.repo, ['merge-base', '--is-ancestor', anc, desc]).then((x) => x.ok)

  /** Local or remote branch. Async because "Fast-forward" depends on ancestry. */
  const branch = async (ref: Ref): Promise<MenuItem[]> => {
    if (ref.kind === 'tag') return tag(ref)
    const isCur = ref.kind === 'head' && ref.name === cur
    const items: MenuItem[] = []
    if (isCur) {
      items.push({ label: t('m_pull'), onClick: () => a.pullBranch(ref) }, { label: t('m_push', { name: ref.name }), onClick: () => a.pushBranch(ref) }, { label: t('m_setUpstream'), onClick: () => a.setUpstream(ref) })
      if (a.trunk && a.trunk !== ref.name && a.localExists(a.trunk))
        items.push(
          SEP,
          { label: t('mergeInto', { src: ref.name, dst: a.trunk }), onClick: () => a.mergeInto(ref.name, a.trunk!) },
          { label: t('rebaseOnto', { cur: ref.name, onto: a.trunk }), onClick: () => a.rebaseOnto(ref.name, a.trunk!) }
        )
    } else {
      items.push({ label: t('m_checkout', { name: ref.name }), onClick: () => a.checkoutBranch(ref) })
      if (cur) {
        // GitKraken: when the other branch is behind, offer to fast-forward it to where we are.
        if (ref.kind === 'head' && ref.hash !== snap.status.head && snap.status.head && (await isAncestor(ref.hash, snap.status.head)))
          items.push({ label: t('m_ff', { a: ref.name, b: cur }), onClick: () => a.fastForward(ref.name, cur) })
        if (ref.kind === 'head' && cur && ref.hash !== snap.status.head && snap.status.head && (await isAncestor(snap.status.head, ref.hash)))
          items.push({ label: t('m_ff', { a: cur, b: ref.name }), onClick: () => a.mergeInto(ref.name, cur) })
        items.push(
          SEP,
          { label: t('mergeInto', { src: ref.name, dst: cur }), onClick: () => a.mergeInto(ref.name, cur) },
          ...(ref.kind === 'head' ? [{ label: t('mergeInto', { src: cur, dst: ref.name }), onClick: () => a.mergeInto(cur, ref.name) }] : []),
          { label: t('rebaseOnto', { cur, onto: ref.name }), onClick: () => a.rebaseOnto(cur, ref.name) },
          { label: t('m_irebase', { cur, onto: ref.name }), onClick: () => r.openRebase({ onto: ref.name, branch: cur }) }
        )
      }
    }
    items.push(SEP, { label: t('branchHere'), onClick: () => a.createBranch(ref.name) })
    // GitKraken: "Create worktree from {branch}" (a branch already checked out elsewhere opens that worktree)
    const wt = snap.worktrees.find((w) => w.branch === (ref.kind === 'remote' ? ref.name.split('/').slice(1).join('/') : ref.name))
    if (wt && !wt.main) items.push({ label: t('wtOpenFor', { name: ref.name }), onClick: () => r.openRepo(wt.path) })
    else if (!isCur && ref.kind === 'head') items.push({ label: t('wtCreateFrom', { name: ref.name }), onClick: () => a.addWorktree(ref.name) })
    if (ref.kind === 'head') {
      if (!isCur) items.push({ label: t('m_push', { name: ref.name }), onClick: () => a.pushBranch(ref) }, { label: t('m_setUpstream'), onClick: () => a.setUpstream(ref) })
      items.push(SEP, { label: t('m_rename', { name: ref.name }), onClick: () => a.renameBranch(ref) })
      if (!isCur) {
        items.push({ label: t('m_delete', { name: ref.name }), danger: true, onClick: () => a.deleteBranch(ref) })
        const remote = a.remoteBranchOf(ref)
        if (remote) items.push({ label: t('m_deleteBoth', { a: ref.name, b: remote }), danger: true, onClick: () => a.deleteLocalAndRemote(ref, remote) })
      }
    } else {
      items.push(SEP, { label: t('m_delete', { name: ref.name }), danger: true, onClick: () => a.deleteBranch(ref) })
    }
    // GitKraken: "Start a pull request" from a branch that has no open PR yet (GitHub remotes only)
    const short = ref.kind === 'remote' ? ref.name.split('/').slice(1).join('/') : ref.name
    if (r.prs && short !== a.trunk && !r.prs.some((p) => p.head === short)) items.push(SEP, { label: t('prStart'), onClick: () => r.openPrDialog(short) })
    items.push(SEP, ...hideItems(ref), SEP, { label: t('m_copyBranch'), onClick: () => copy(ref.name) })
    if (!isCur) items.push({ label: t('m_explainBranch'), onClick: () => a.compareClaude(ref.name) })
    return tidy(items)
  }

  const tag = (ref: Ref): MenuItem[] =>
    tidy([
      { label: t('m_tagCheckout', { name: ref.name }), onClick: () => a.withAutoStash('Checkout', ['switch', '--detach', ref.name], `checking out "${ref.name}"`) },
      { label: t('branchHere'), onClick: () => a.createBranch(ref.name) },
      { label: t('gotoCommit'), onClick: () => select({ kind: 'commit', hash: ref.hash }) },
      SEP,
      { label: t('m_tagPush'), onClick: () => a.pushTag(ref) },
      { label: t('m_tagDeleteLocal', { name: ref.name }), danger: true, onClick: () => run(`Delete tag ${ref.name}`, ['tag', '-d', ref.name]) },
      ...snap.remotes.map((remote) => ({ label: t('m_tagDeleteRemote', { name: ref.name, remote }), danger: true, onClick: () => a.deleteTagRemote(ref, remote) })),
      SEP,
      { label: t('m_copyTag'), onClick: () => copy(ref.name) }
    ])

  /**
   * Graph row. `selected` = all selected hashes when the row is part of a multi-selection.
   * GitKraken puts the branch's own actions first when the row is a branch tip.
   */
  const commit = async (c: Commit, refsHere: Ref[], selected: string[] | null): Promise<MenuItem[]> => {
    const head = snap.status.head
    if (selected && selected.length > 1) {
      return tidy([
        { label: t('m_cherryN', { n: selected.length }), onClick: () => a.cherryPick(selected) },
        { label: t('m_squashN', { n: selected.length }), onClick: () => a.squash(selected) },
        { label: t('m_dropN', { n: selected.length }), danger: true, onClick: () => a.drop(selected) }
      ])
    }
    const locals = refsHere.filter((x) => x.kind === 'head')
    const primary = locals.find((x) => x.isCurrent) ?? locals[0] ?? refsHere.find((x) => x.kind === 'remote')
    const localNames = new Set(locals.map((x) => x.name))
    const others = refsHere.filter((x) => x.kind !== 'tag' && x !== primary && !x.isCurrent && !(x.kind === 'remote' && localNames.has(x.name.split('/').slice(1).join('/'))))
    const onHeadLine = !!head && (c.hash === head || (await isAncestor(c.hash, head)))
    const isMerge = c.parents.length > 1
    const items: MenuItem[] = [
      ...(primary ? [...(await branch(primary)), SEP] : []),
      ...others.map((x) => ({ label: t('m_checkout', { name: x.name }), onClick: () => a.checkoutBranch(x) })),
      { label: t('m_checkoutCommit'), onClick: () => a.withAutoStash('Checkout', ['switch', '--detach', c.hash], `checking out "${c.hash.slice(0, 7)}"`) },
      { label: t('branchHere'), onClick: () => a.createBranch(c.hash) },
      { label: t('m_tagHere'), onClick: () => a.createTag(c.hash) },
      { label: t('m_annTagHere'), onClick: () => a.createAnnotatedTag(c.hash) },
      SEP
    ]
    if (c.hash !== head) items.push({ label: t('m_cherry'), onClick: () => run('Cherry-pick', ['cherry-pick', ...(isMerge ? ['-m', '1'] : []), c.hash]) })
    if (cur && c.hash !== head) {
      items.push({
        label: t('m_resetTo', { name: cur }),
        onClick: () =>
          ui.menu({ clientX: window.innerWidth / 2 - 140, clientY: window.innerHeight / 3 }, [
            { label: t('resetSoft'), onClick: () => a.reset(c.hash, 'soft') },
            { label: t('resetMixed'), onClick: () => a.reset(c.hash, 'mixed') },
            { label: t('resetHard'), danger: true, onClick: () => a.reset(c.hash, 'hard') }
          ])
      })
      items.push({ label: t('m_rebaseOntoCommit', { name: cur }), onClick: () => a.rebaseCurrentOnto(c.hash) })
    }
    items.push({ label: t('m_revert'), onClick: () => run('Revert', ['revert', '--no-edit', ...(isMerge ? ['-m', '1'] : []), c.hash]) })
    if (onHeadLine && !isMerge && cur) {
      items.push(
        SEP,
        { label: t('m_editMsg'), onClick: () => a.editMessage(c.hash) },
        ...(c.parents.length ? [{ label: t('m_squash'), onClick: () => a.squash([c.hash]) }] : []),
        { label: t('m_drop'), danger: true, onClick: () => a.drop([c.hash]) }
      )
      if (c.hash !== head) items.push({ label: t('m_irebaseChildren'), onClick: () => r.openRebase({ onto: c.hash, branch: cur }) })
    }
    items.push(
      SEP,
      { label: t('m_compareWip'), onClick: () => select({ kind: 'compare', hash: c.hash }) },
      SEP,
      { label: t('claudeExplain'), onClick: () => a.askClaudeCommit(c.hash) },
      { label: t('claudeReview'), onClick: () => a.reviewClaudeCommit(c.hash) },
      SEP,
      { label: t('m_copySha'), hint: c.hash.slice(0, 7), onClick: () => copy(c.hash) },
      { label: t('copyMessage'), onClick: () => copy(c.subject) }
    )
    return tidy(items)
  }

  const stash = (s: Stash): MenuItem[] =>
    tidy([
      { label: t('m_stashApply'), onClick: () => run('Stash apply', ['stash', 'apply', s.ref]) },
      { label: t('m_stashPop'), onClick: () => run('Stash pop', ['stash', 'pop', s.ref]) },
      { label: t('m_stashEdit'), onClick: () => a.editStashMessage(s) },
      SEP,
      { label: t('m_stashDelete'), danger: true, onClick: async () => (await ui.confirm(t('deleteStashQ', { ref: s.ref }), s.message, true)) && run('Stash drop', ['stash', 'drop', s.ref]) }
    ])

  /** LFS: lock / unlock tracked files, start tracking a file type. */
  const lfsItems = (path: string): MenuItem[] => {
    const lfs = r.lfs
    if (!lfs?.installed) return []
    const tracked = lfs.patterns.some((p) => matchesPattern(path, p))
    const lock = lfs.locks.find((l) => l.path === path)
    const ext = path.includes('.') ? `*.${path.split('.').pop()}` : null
    return [
      SEP,
      ...(tracked && !lock ? [{ label: t('lfsLock'), onClick: () => a.lfsLock(path) }] : []),
      ...(lock ? [{ label: t('lfsUnlock'), onClick: () => a.lfsUnlock(path) }, { label: t('lfsForceUnlock'), danger: true, onClick: () => a.lfsUnlock(path, true) }] : []),
      ...(!tracked && ext ? [{ label: t('lfsTrack', { p: ext }), onClick: () => a.lfsTrack(ext) }] : [])
    ]
  }

  /** File row; `hash` = the commit it is shown in (null = working directory). */
  const file = (path: string, hash: string | null, deleted = false): MenuItem[] =>
    tidy([
      { label: t('fileHistory'), onClick: () => r.openFile(path, 'history') },
      { label: t('blame'), disabled: deleted, onClick: () => r.openFile(path, 'blame', hash ?? undefined) },
      ...(hash ? [SEP, { label: t('m_restoreFile'), onClick: () => a.restoreFile(hash, path) }] : []),
      ...lfsItems(path),
      SEP,
      { label: t('m_copyFilePath'), onClick: () => copy(path) },
      { label: t('m_openInFm'), disabled: deleted, onClick: () => api.showInFolder(r.repo, path) }
    ])

  const remote = (name: string): MenuItem[] =>
    tidy([
      { label: t('m_fetchRemote', { name }), onClick: () => run(`Fetch ${name}`, ['fetch', '--prune', name]) },
      { label: t('m_editRemote', { name }), onClick: () => a.editRemote(name) },
      SEP,
      { label: t('m_removeRemote', { name }), danger: true, onClick: () => a.removeRemote(name) }
    ])

  /** Open a menu whose items are computed asynchronously. */
  const open = async (e: { clientX: number; clientY: number; preventDefault?: () => void; stopPropagation?: () => void }, items: MenuItem[] | Promise<MenuItem[]>): Promise<void> => {
    e.preventDefault?.()
    e.stopPropagation?.()
    const pos = { clientX: e.clientX, clientY: e.clientY }
    ui.menu(pos, await items)
  }

  return { branch, tag, commit, stash, file, remote, open }
}
