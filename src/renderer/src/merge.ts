// Conflict-marker parsing and resolution composing for the merge tool. Pure functions (unit tested).

export interface TextSeg {
  kind: 'text'
  lines: string[]
}

export interface ConflictSeg {
  kind: 'conflict'
  ours: string[]
  base: string[] | null // present with merge.conflictStyle=diff3/zdiff3
  theirs: string[]
  oursLabel: string
  theirsLabel: string
}

export type Seg = TextSeg | ConflictSeg

export interface ParsedFile {
  segs: Seg[]
  eol: '\n' | '\r\n'
  trailingNewline: boolean
}

export interface Choice {
  ours: Set<number> // selected line indexes of the ours side
  theirs: Set<number>
  theirsFirst: boolean
  custom: string[] | null // overrides line picks (Claude result or hand edit)
}

export function parseConflicts(content: string): ParsedFile {
  const eol = content.includes('\r\n') ? '\r\n' : '\n'
  const trailingNewline = content.endsWith('\n')
  const lines = content.split(/\r?\n/)
  if (trailingNewline) lines.pop()
  const segs: Seg[] = []
  let text: string[] = []
  let i = 0
  while (i < lines.length) {
    const l = lines[i]
    if (l.startsWith('<<<<<<<')) {
      // Find the matching end before committing to a conflict, so stray markers stay plain text.
      const end = lines.findIndex((x, k) => k > i && x.startsWith('>>>>>>>'))
      const mid = lines.findIndex((x, k) => k > i && x.startsWith('=======') && (end === -1 || k < end))
      if (end !== -1 && mid !== -1) {
        if (text.length) segs.push({ kind: 'text', lines: text })
        text = []
        const baseIdx = lines.findIndex((x, k) => k > i && k < mid && x.startsWith('|||||||'))
        const ours = lines.slice(i + 1, baseIdx !== -1 ? baseIdx : mid)
        const base = baseIdx !== -1 ? lines.slice(baseIdx + 1, mid) : null
        const theirs = lines.slice(mid + 1, end)
        segs.push({
          kind: 'conflict',
          ours,
          base,
          theirs,
          oursLabel: l.slice(7).trim(),
          theirsLabel: lines[end].slice(7).trim()
        })
        i = end + 1
        continue
      }
    }
    text.push(l)
    i++
  }
  if (text.length) segs.push({ kind: 'text', lines: text })
  return { segs, eol, trailingNewline }
}

export const emptyChoice = (): Choice => ({ ours: new Set(), theirs: new Set(), theirsFirst: false, custom: null })

export function allOf(n: number): Set<number> {
  return new Set(Array.from({ length: n }, (_, i) => i))
}

export function isResolved(c: Choice | undefined): boolean {
  return !!c && (c.custom !== null || c.ours.size > 0 || c.theirs.size > 0)
}

/** Lines a conflict resolves to; null when the user has not decided yet. */
export function resolveConflict(seg: ConflictSeg, c: Choice | undefined): string[] | null {
  if (!c || !isResolved(c)) return null
  if (c.custom !== null) return c.custom
  const ours = seg.ours.filter((_, i) => c.ours.has(i))
  const theirs = seg.theirs.filter((_, i) => c.theirs.has(i))
  return c.theirsFirst ? [...theirs, ...ours] : [...ours, ...theirs]
}

/** Compose the output file. Undecided conflicts keep their original markers so nothing is silently lost. */
export function compose(file: ParsedFile, choices: Map<number, Choice>): string {
  const out: string[] = []
  file.segs.forEach((s, idx) => {
    if (s.kind === 'text') {
      out.push(...s.lines)
      return
    }
    const r = resolveConflict(s, choices.get(idx))
    if (r) out.push(...r)
    else {
      out.push(`<<<<<<< ${s.oursLabel}`.trimEnd(), ...s.ours)
      if (s.base) out.push('|||||||', ...s.base)
      out.push('=======', ...s.theirs, `>>>>>>> ${s.theirsLabel}`.trimEnd())
    }
  })
  return out.join(file.eol) + (file.trailingNewline ? file.eol : '')
}

export function conflictIndexes(file: ParsedFile): number[] {
  return file.segs.flatMap((s, i) => (s.kind === 'conflict' ? [i] : []))
}

export function hasMarkers(content: string): boolean {
  return /^<<<<<<< /m.test(content) && /^>>>>>>> /m.test(content)
}
