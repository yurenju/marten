import { describe, expect, it } from 'vitest'
import { pathForPendingCreate, type PendingCreate } from './offline'

const create = (over: Partial<PendingCreate> = {}): PendingCreate => ({
  id: 'abc',
  folder: '',
  source: '# 捷運上想到的\n\n記一下。\n',
  createdAt: new Date(2026, 6, 29, 15, 30).getTime(),
  ...over,
})

describe('pathForPendingCreate', () => {
  it('names the note after its first line', () => {
    expect(pathForPendingCreate(create(), new Set())).toBe('捷運上想到的.md')
  })

  it('keeps it in the folder it was started in', () => {
    expect(pathForPendingCreate(create({ folder: '讀書筆記/心得' }), new Set())).toBe(
      '讀書筆記/心得/捷運上想到的.md',
    )
  })

  it('falls back to a timestamp when there is no first line to use', () => {
    // Still better than `untitled-3`: a date is something the user can recognise, and
    // path is all v1 can search (ADR-0002).
    expect(pathForPendingCreate(create({ source: '\n\n' }), new Set())).toBe('2026-07-29 1530.md')
  })

  it('does not overwrite a name taken while it was queued', () => {
    expect(pathForPendingCreate(create(), new Set(['捷運上想到的.md']))).toBe('捷運上想到的 2.md')
  })
})
