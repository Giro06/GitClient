// The one thing the user most likely wants to do next, from the repo state. Pure (unit tested).
import type { RepoStatus } from '../../shared/types'

export type NextStep =
  | { kind: 'resolve'; n: number }
  | { kind: 'continue'; op: NonNullable<RepoStatus['op']> }
  | { kind: 'commit'; n: number } // staged files
  | { kind: 'commitAll'; n: number } // only unstaged changes
  | { kind: 'publish'; branch: string }
  | { kind: 'sync'; ahead: number; behind: number }
  | { kind: 'pull'; behind: number }
  | { kind: 'push'; ahead: number }
  | { kind: 'openPr'; branch: string }
  | { kind: 'detached' }
  | { kind: 'upToDate' }

export interface NextStepContext {
  /** the repo has at least one remote */
  hasRemote: boolean
  /** current branch is the trunk (no PR suggested for it) */
  onTrunk: boolean
  /** a GitHub remote, so a pull request can be opened */
  github: boolean
  /** an open PR already exists for the current branch */
  hasOpenPr: boolean
}

export function nextStep(st: RepoStatus, ctx: NextStepContext): NextStep {
  if (st.conflicted.length) return { kind: 'resolve', n: st.conflicted.length }
  if (st.op) return { kind: 'continue', op: st.op }
  if (st.staged.length) return { kind: 'commit', n: st.staged.length }
  if (st.unstaged.length) return { kind: 'commitAll', n: st.unstaged.length }
  if (!st.branch) return { kind: 'detached' }
  if (!st.head) return { kind: 'upToDate' }
  if (!st.upstream) return ctx.hasRemote ? { kind: 'publish', branch: st.branch } : { kind: 'upToDate' }
  if (st.ahead && st.behind) return { kind: 'sync', ahead: st.ahead, behind: st.behind }
  if (st.behind) return { kind: 'pull', behind: st.behind }
  if (st.ahead) return { kind: 'push', ahead: st.ahead }
  if (ctx.github && !ctx.onTrunk && !ctx.hasOpenPr) return { kind: 'openPr', branch: st.branch }
  return { kind: 'upToDate' }
}
