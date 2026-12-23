import { expect, it } from 'vitest'
import {
  getMoveIntoView,
  isInPin,
  placeCommentBox,
  toCanvasPoint,
  toGlyphPoint,
} from '@/features/editor/comments/commentPlaces'
import { formatCommentTime } from '@/features/editor/comments/commentTime'

const SIZE = { width: 800, height: 600 }

it('keeps the place in the glyph whatever the view is', () => {
  for (const zoom of [0.1, 0.46, 12]) {
    const view = {
      size: SIZE,
      viewport: { zoom, pan: { x: 13, y: -40 } },
      origin: { x: 1000, y: 0 },
    }
    const place = { x: 120, y: -80 }
    expect(toGlyphPoint(toCanvasPoint(place, view), view)).toEqual(place)
  }
})

it('is hit on its body, and around it by a finger', () => {
  const place = { x: 100, y: 100 }
  expect(isInPin({ x: 111, y: 89 }, place, false)).toBe(true)
  expect(isInPin({ x: 95, y: 104 }, place, false)).toBe(false)
  expect(isInPin({ x: 95, y: 104 }, place, true)).toBe(true)
})

it.each([
  [SIZE, 0, 0],
  [SIZE, 790, 590],
  [SIZE, 400, 300],
  [{ width: 390, height: 640 }, 200, 100],
  [{ width: 390, height: 787 }, 200, 400],
  [{ width: 390, height: 640 }, 20, 630],
  [{ width: 260, height: 300 }, 250, 10],
])('puts the box inside a canvas of %o for a pin at %i, %i', (size, x, y) => {
  const { left, width, maxHeight, ...rest } = placeCommentBox({ x, y }, size)
  expect(left).toBeGreaterThanOrEqual(0)
  expect(left + width).toBeLessThanOrEqual(size.width)
  const offset = 'top' in rest ? rest.top! : rest.bottom!
  expect(offset).toBeGreaterThanOrEqual(0)
  expect(offset + maxHeight).toBeLessThanOrEqual(size.height)
  expect(maxHeight).toBeGreaterThan(100)
  const isBeside = left > x + 22 || left + width < x
  const isBelow = 'top' in rest && offset > y
  const isAbove = 'bottom' in rest && size.height - offset < y - 22
  expect(isBeside || isBelow || isAbove).toBe(true)
})

it('moves only to what is out of view', () => {
  expect(getMoveIntoView({ x: 400, y: 200 }, SIZE)).toEqual({ x: 0, y: 0 })
  expect(getMoveIntoView({ x: 900, y: 200 }, SIZE)).toEqual({ x: -500, y: 100 })
})

it('gives no time for what is none', () => {
  expect(formatCommentTime(undefined, 'zh-TW')).toBeNull()
  expect(formatCommentTime('昨天', 'zh-TW')).toBeNull()
  const now = new Date(2026, 5, 1)
  const time = new Date(2026, 4, 3, 14, 5).toISOString()
  expect(formatCommentTime(time, 'zh-TW', now)).toMatch(/^5\/3\s14:05$/)
  expect(formatCommentTime(time, 'zh-TW', new Date(2027, 1, 1))).toContain(
    '2026'
  )
})
