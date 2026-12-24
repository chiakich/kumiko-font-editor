import { describe, expect, it } from 'vitest'
import {
  CLOSED_PARTS,
  closeParts,
  followParts,
  leaveParts,
  movesFreeArea,
  openParts,
  type PartsNeed,
  type PartsWindow,
} from '@/features/editor/windows/partsRules'

const follow = (
  steps: Array<[glyphId: string, need: PartsNeed]>,
  from: PartsWindow = CLOSED_PARTS
) =>
  steps.reduce(
    (state, [glyphId, need]) => followParts(state, glyphId, need),
    from
  )

describe('the window of the parts', () => {
  it('comes up only when a part is missing for sure', () => {
    expect(follow([['a', 'missing']]).isOpen).toBe(true)
    expect(
      follow([
        ['a', 'loading'],
        ['a', 'missing'],
      ]).isOpen
    ).toBe(true)
    expect(follow([['a', 'unknown']]).isOpen).toBe(false)
    expect(follow([['a', 'loading']]).isOpen).toBe(false)
    expect(follow([['a', 'complete']]).isOpen).toBe(false)
  })

  it('goes with the last part, and is back when that is undone', () => {
    const done = follow([
      ['a', 'missing'],
      ['a', 'unknown'],
      ['a', 'missing'],
      ['a', 'complete'],
    ])
    expect(done.isOpen).toBe(false)
    expect(followParts(done, 'a', 'missing').isOpen).toBe(true)
  })

  it('stays away from a character whose parts were there', () => {
    expect(
      follow([
        ['a', 'complete'],
        ['a', 'missing'],
      ]).isOpen
    ).toBe(false)
  })

  it('stays closed for a character it was closed for, and only for that', () => {
    const closed = closeParts(follow([['a', 'missing']]))
    expect(closed.isOpen).toBe(false)
    expect(followParts(closed, 'a', 'missing').isOpen).toBe(false)
    const other = followParts(closed, 'b', 'missing')
    expect(other.isOpen).toBe(true)
    expect(followParts(other, 'a', 'missing').isOpen).toBe(false)
  })

  it('stays open when it was opened by hand', () => {
    const opened = openParts(follow([['a', 'complete']]))
    const later = follow(
      [
        ['a', 'missing'],
        ['a', 'complete'],
        ['b', 'complete'],
        ['c', 'missing'],
        ['c', 'complete'],
      ],
      opened
    )
    expect(later.isOpen).toBe(true)
    expect(followParts(closeParts(later), 'd', 'complete').isOpen).toBe(false)
  })

  it('goes when the next character needs nothing', () => {
    const opened = follow([['a', 'missing']])
    // It does not blink on the way from one empty character to the next.
    expect(followParts(opened, 'b', 'loading').isOpen).toBe(true)
    expect(
      follow(
        [
          ['b', 'loading'],
          ['b', 'unknown'],
        ],
        opened
      ).isOpen
    ).toBe(false)
  })

  it('comes up again when the same character is opened again', () => {
    const left = leaveParts(follow([['a', 'missing']]))
    expect(left.isOpen).toBe(false)
    expect(followParts(left, 'a', 'missing').isOpen).toBe(true)
    expect(leaveParts(openParts(left)).isOpen).toBe(true)
    const closed = leaveParts(closeParts(follow([['a', 'missing']])))
    expect(followParts(closed, 'a', 'missing').isOpen).toBe(false)
  })

  it('moves the character only when that was just opened', () => {
    const complete = follow([['a', 'complete']])
    const missing = follow([['a', 'missing']])
    expect(movesFreeArea(CLOSED_PARTS, missing)).toBe(true)
    expect(movesFreeArea(missing, followParts(missing, 'b', 'complete'))).toBe(
      true
    )
    // By hand, with the last part, and when that is undone.
    const done = followParts(missing, 'a', 'complete')
    expect(movesFreeArea(complete, openParts(complete))).toBe(false)
    expect(movesFreeArea(missing, closeParts(missing))).toBe(false)
    expect(movesFreeArea(missing, done)).toBe(false)
    expect(movesFreeArea(done, followParts(done, 'a', 'missing'))).toBe(false)
  })

  it('moves it for a sheet with the last part too, but not by hand', () => {
    const missing = follow([['a', 'missing']])
    const done = followParts(missing, 'a', 'complete')
    expect(movesFreeArea(missing, done, true)).toBe(true)
    expect(movesFreeArea(done, followParts(done, 'a', 'missing'), true)).toBe(
      true
    )
    expect(movesFreeArea(done, openParts(done), true)).toBe(false)
    expect(movesFreeArea(missing, closeParts(missing), true)).toBe(false)
  })
})
