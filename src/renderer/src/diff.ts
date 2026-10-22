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
