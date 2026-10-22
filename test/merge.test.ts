import { describe, expect, it } from 'vitest'
import { allOf, compose, ConflictSeg, conflictIndexes, emptyChoice, hasMarkers, isResolved, parseConflicts } from '../src/renderer/src/merge'

const DIFF3 = [
  'top',
  '<<<<<<< HEAD',
  'ours 1',
  'ours 2',
  '||||||| base',
  'base 1',
  '=======',
  'theirs 1',
  '>>>>>>> feature',
  'middle',
  '<<<<<<< HEAD',
  'A',
  '=======',
  'B',
  '>>>>>>> feature',
  'bottom',
  ''
].join('\n')

describe('merge: parseConflicts', () => {
  it('splits text and conflict segments with labels and base', () => {
    const f = parseConflicts(DIFF3)
    expect(f.segs.map((s) => s.kind)).toEqual(['text', 'conflict', 'text', 'conflict', 'text'])
    const c1 = f.segs[1] as ConflictSeg
    expect(c1.ours).toEqual(['ours 1', 'ours 2'])
    expect(c1.base).toEqual(['base 1'])
    expect(c1.theirs).toEqual(['theirs 1'])
    expect(c1.oursLabel).toBe('HEAD')
    expect(c1.theirsLabel).toBe('feature')
    expect((f.segs[3] as ConflictSeg).base).toBeNull()
    expect(conflictIndexes(f)).toEqual([1, 3])
  })

  it('treats an unterminated marker as plain text', () => {
    const f = parseConflicts('a\n<<<<<<< HEAD\nb\n')
    expect(f.segs).toHaveLength(1)
    expect(f.segs[0].kind).toBe('text')
  })

  it('detects markers', () => {
    expect(hasMarkers(DIFF3)).toBe(true)
    expect(hasMarkers('no conflicts here\n')).toBe(false)
  })
})

describe('merge: compose', () => {
  it('round-trips undecided conflicts unchanged (diff3 base label dropped)', () => {
    const f = parseConflicts(DIFF3)
    const out = compose(f, new Map())
    expect(parseConflicts(out).segs).toEqual(f.segs.map((s) => (s.kind === 'conflict' ? { ...s } : s)))
    expect(out.endsWith('bottom\n')).toBe(true)
  })

  it('applies ours / theirs / both / partial line picks / custom', () => {
    const f = parseConflicts(DIFF3)
    const m = new Map()
    m.set(1, { ...emptyChoice(), ours: new Set([1]), theirs: allOf(1) }) // "ours 2" + "theirs 1"
    m.set(3, { ...emptyChoice(), ours: allOf(1), theirs: allOf(1), theirsFirst: true })
    expect(compose(f, m)).toBe('top\nours 2\ntheirs 1\nmiddle\nB\nA\nbottom\n')
    m.set(3, { ...emptyChoice(), custom: ['C'] })
    expect(compose(f, m)).toBe('top\nours 2\ntheirs 1\nmiddle\nC\nbottom\n')
    m.set(3, { ...emptyChoice(), custom: [] })
    expect(compose(f, m)).toBe('top\nours 2\ntheirs 1\nmiddle\nbottom\n')
  })

  it('preserves CRLF line endings and missing trailing newline', () => {
    const crlf = 'x\r\n<<<<<<< HEAD\r\na\r\n=======\r\nb\r\n>>>>>>> t\r\ny'
    const f = parseConflicts(crlf)
    expect(f.eol).toBe('\r\n')
    expect(f.trailingNewline).toBe(false)
    expect(compose(f, new Map([[1, { ...emptyChoice(), theirs: allOf(1) }]]))).toBe('x\r\nb\r\ny')
  })

  it('isResolved reflects picks and custom', () => {
    expect(isResolved(undefined)).toBe(false)
    expect(isResolved(emptyChoice())).toBe(false)
    expect(isResolved({ ...emptyChoice(), custom: [] })).toBe(true)
    expect(isResolved({ ...emptyChoice(), ours: new Set([0]) })).toBe(true)
  })
})
