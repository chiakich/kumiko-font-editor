import { describe, expect, it } from 'vitest'
import {
  mergeGlyphOrder,
  mergePlistDict,
  mergeUfoLib,
} from '@/lib/git/derivedPlistMerge'

describe('merging derived plists', () => {
  it('slots a new name beside its series instead of at the end', () => {
    const base = ['uni4E00', 'uni4E05', 'uni5000', 'zero']
    expect(mergeGlyphOrder(base, [...base, 'uni4E01'], base).value).toEqual([
      'uni4E00',
      'uni4E01',
      'uni4E05',
      'uni5000',
      'zero',
    ])
  })

  it('keeps additions and removals from both sides', () => {
    expect(
      mergePlistDict(
        { a: '1', b: '1', c: '1' },
        { a: '1', c: '1', d: '1' },
        { a: '1', b: '1', e: '1' }
      )
    ).toEqual({ value: { a: '1', e: '1', d: '1' }, conflicts: [] })
  })

  it('reports a setting both sides changed', () => {
    expect(mergeUfoLib({ setting: 1 }, { setting: 2 }, { setting: 3 })).toEqual(
      { value: { setting: 3 }, conflicts: ['setting'] }
    )
  })
})
