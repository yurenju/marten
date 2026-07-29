import { describe, expect, it } from 'vitest'
import { mergeBlocks } from './merge'
import type { Patch } from './patch'

const BASE = '第一段。\n\n第二段。\n\n第三段。\n'

/** Our edit to the second block, expressed the way the editor reports it. */
const OURS: Patch[] = [{ from: 1, to: 2, text: '我改的第二段。\n\n' }]

describe('mergeBlocks', () => {
  it('merges when the two sides touched different blocks', () => {
    const theirs = '第一段。\n\n第二段。\n\n他們改的第三段。\n'
    const result = mergeBlocks(BASE, OURS, theirs)

    expect(result).toEqual({
      ok: true,
      source: '第一段。\n\n我改的第二段。\n\n他們改的第三段。\n',
    })
  })

  it('keeps a block the other side inserted', () => {
    const theirs = '第一段。\n\n插入的一段。\n\n第二段。\n\n第三段。\n'
    const result = mergeBlocks(BASE, OURS, theirs)

    expect(result).toEqual({
      ok: true,
      source: '第一段。\n\n插入的一段。\n\n我改的第二段。\n\n第三段。\n',
    })
  })

  it('drops a clean block the other side deleted', () => {
    const theirs = '第一段。\n\n第二段。\n\n'
    const result = mergeBlocks(BASE, OURS, theirs)

    expect(result).toEqual({ ok: true, source: '第一段。\n\n我改的第二段。\n\n' })
  })

  it('refuses when both sides changed the same block', () => {
    const theirs = '第一段。\n\n他們改的第二段。\n\n第三段。\n'
    expect(mergeBlocks(BASE, OURS, theirs)).toEqual({ ok: false, reason: 'overlapping-edit' })
  })

  it('refuses when the other side deleted a block we edited', () => {
    const theirs = '第一段。\n\n第三段。\n'
    expect(mergeBlocks(BASE, OURS, theirs)).toEqual({ ok: false, reason: 'overlapping-edit' })
  })

  it('refuses when the block we edited is not unique, because alignment is a guess', () => {
    // ADR-0003: these notes contain many identical `---` separators. An ambiguous
    // alignment produces a merge that looks plausible and is silently wrong.
    const base = '前言。\n\n---\n\n第二段。\n\n---\n\n第四段。\n'
    const ours: Patch[] = [{ from: 1, to: 2, text: '***\n\n' }]
    const theirs = '前言。\n\n---\n\n第二段。\n\n---\n\n改過的第四段。\n'

    expect(mergeBlocks(base, ours, theirs)).toEqual({ ok: false, reason: 'ambiguous-alignment' })
  })

  it('merges when the duplicate blocks are nowhere near our edit', () => {
    const base = '前言。\n\n---\n\n第二段。\n\n---\n\n第四段。\n'
    const ours: Patch[] = [{ from: 2, to: 3, text: '我改的第二段。\n\n' }]
    const theirs = '前言。\n\n---\n\n第二段。\n\n---\n\n他們改的第四段。\n'

    expect(mergeBlocks(base, ours, theirs)).toEqual({
      ok: true,
      source: '前言。\n\n---\n\n我改的第二段。\n\n---\n\n他們改的第四段。\n',
    })
  })

  it('returns our own source when the other side changed nothing', () => {
    const result = mergeBlocks(BASE, OURS, BASE)
    expect(result).toEqual({ ok: true, source: '第一段。\n\n我改的第二段。\n\n第三段。\n' })
  })

  it('leaves untouched bytes identical, including odd blank-line runs', () => {
    const base = '第一段。\n\n\n\n第二段。\n\n第三段。\n'
    const ours: Patch[] = [{ from: 1, to: 2, text: '我改的第二段。\n\n' }]
    const theirs = '第一段。\n\n\n\n第二段。\n\n他們的第三段。\n'

    const result = mergeBlocks(base, ours, theirs)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.source.startsWith('第一段。\n\n\n\n')).toBe(true)
  })
})
