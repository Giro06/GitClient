// Unified diff parsing and partial-patch construction for hunk/line staging.

export type LineKind = 'ctx' | 'add' | 'del' | 'meta'

export interface DiffLine {
  kind: LineKind
  text: string // without the leading +/-/space
  raw: string
  oldNo?: number
  newNo?: number
}

export interface Hunk {
  header: string
  lines: DiffLine[]
}

export interface FileDiff {
  header: string[] // "diff --git" ... "+++ b/..."
  hunks: Hunk[]
  binary: boolean
}

export function parseDiff(text: string): FileDiff {
  const lines = text.split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  const fd: FileDiff = { header: [], hunks: [], binary: false }
  let hunk: Hunk | null = null
  let oldNo = 0
  let newNo = 0
  for (const raw of lines) {
    if (raw.startsWith('@@')) {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw)
      oldNo = m ? Number(m[1]) : 0
      newNo = m ? Number(m[2]) : 0
      hunk = { header: raw, lines: [] }
      fd.hunks.push(hunk)
      continue
    }
    if (!hunk) {
      if (raw.startsWith('Binary files') || raw.startsWith('GIT binary patch')) fd.binary = true
      fd.header.push(raw)
      continue
    }
    const c = raw[0]
    if (c === '+') hunk.lines.push({ kind: 'add', text: raw.slice(1), raw, newNo: newNo++ })
    else if (c === '-') hunk.lines.push({ kind: 'del', text: raw.slice(1), raw, oldNo: oldNo++ })
    else if (c === '\\') hunk.lines.push({ kind: 'meta', text: raw, raw })
    else hunk.lines.push({ kind: 'ctx', text: raw.slice(1), raw, oldNo: oldNo++, newNo: newNo++ })
  }
  return fd
}

/**
 * Build a patch containing only the selected lines of a hunk.
 * forward=true: patch will be applied as-is (staging worktree -> index).
 * forward=false: patch will be applied with -R (unstaging, discarding).
 * Unselected changes must become no-ops: with forward application an unselected '-' line still exists
 * in the target so it turns into context and an unselected '+' is dropped; reverse application mirrors that.
 */
export function buildPatch(fd: FileDiff, hunkIdx: number, selected: Set<number> | null, forward: boolean): string {
  const h = fd.hunks[hunkIdx]
  const out: string[] = [...fd.header, h.header]
  let lastKept = true
  h.lines.forEach((l, i) => {
    if (l.kind === 'meta') {
      if (lastKept) out.push(l.raw)
      return
    }
    if (l.kind === 'ctx' || !selected || selected.has(i)) {
      out.push(l.raw)
      lastKept = true
      return
    }
    const keepAsContext = forward ? l.kind === 'del' : l.kind === 'add'
    if (keepAsContext) {
      out.push(' ' + l.text)
      lastKept = true
    } else {
      lastKept = false
    }
  })
  return out.join('\n') + '\n'
}

export interface WordSeg {
  text: string
  changed: boolean
}

const tokenize = (s: string): string[] => s.match(/\w+|\s+|[^\w\s]/g) ?? []

/** Token-level diff of two lines (LCS), for highlighting what changed inside a modified line. */
export function wordDiff(a: string, b: string): { a: WordSeg[]; b: WordSeg[] } | null {
  const ta = tokenize(a)
  const tb = tokenize(b)
  if (ta.length * tb.length > 160_000) return null // pathological lines: skip highlighting
  const dp: number[][] = Array.from({ length: ta.length + 1 }, () => new Array(tb.length + 1).fill(0))
  for (let i = ta.length - 1; i >= 0; i--)
    for (let j = tb.length - 1; j >= 0; j--) dp[i][j] = ta[i] === tb[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
  // Too little in common: highlighting everything is just noise.
  if (dp[0][0] * 3 < Math.max(ta.length, tb.length)) return null
  const outA: WordSeg[] = []
  const outB: WordSeg[] = []
  const push = (out: WordSeg[], text: string, changed: boolean): void => {
    const last = out[out.length - 1]
    if (last && last.changed === changed) last.text += text
    else out.push({ text, changed })
  }
  let i = 0
  let j = 0
  while (i < ta.length || j < tb.length) {
    if (i < ta.length && j < tb.length && ta[i] === tb[j]) {
      push(outA, ta[i++], false)
      push(outB, tb[j++], false)
    } else if (j < tb.length && (i >= ta.length || dp[i][j + 1] >= dp[i + 1][j])) push(outB, tb[j++], true)
    else push(outA, ta[i++], true)
  }
  return { a: outA, b: outB }
}

/** In a hunk, pair each removed line with the added line that replaced it (runs matched by position). */
export function pairChanges(h: Hunk): Map<number, number> {
  const pairs = new Map<number, number>()
  let i = 0
  while (i < h.lines.length) {
    if (h.lines[i].kind !== 'del') {
      i++
      continue
    }
    const dels: number[] = []
    while (i < h.lines.length && h.lines[i].kind === 'del') dels.push(i++)
    const adds: number[] = []
    while (i < h.lines.length && h.lines[i].kind === 'add') adds.push(i++)
    dels.forEach((d, k) => {
      if (adds[k] !== undefined) {
        pairs.set(d, adds[k])
        pairs.set(adds[k], d)
      }
    })
  }
  return pairs
}

export interface SplitRow {
  left?: { line: DiffLine; idx: number }
  right?: { line: DiffLine; idx: number }
}

/** Side-by-side rows for a hunk: context on both sides, removed lines left, added lines right. */
export function splitRows(h: Hunk): SplitRow[] {
  const rows: SplitRow[] = []
  let i = 0
  while (i < h.lines.length) {
    const l = h.lines[i]
    if (l.kind === 'ctx' || l.kind === 'meta') {
      rows.push({ left: { line: l, idx: i }, right: { line: l, idx: i } })
      i++
      continue
    }
    const dels: number[] = []
    while (i < h.lines.length && h.lines[i].kind === 'del') dels.push(i++)
    const adds: number[] = []
    while (i < h.lines.length && h.lines[i].kind === 'add') adds.push(i++)
    for (let k = 0; k < Math.max(dels.length, adds.length); k++)
      rows.push({
        left: dels[k] !== undefined ? { line: h.lines[dels[k]], idx: dels[k] } : undefined,
        right: adds[k] !== undefined ? { line: h.lines[adds[k]], idx: adds[k] } : undefined
      })
  }
  return rows
}
