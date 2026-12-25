import { expect, it } from 'vitest'
import type { PathData } from '@/domain'
import {
  averageSameParts,
  findSamePart,
  listLikelyHolders,
} from '@/lib/components/partWeight/samePart'
import { makePath, on } from '@/lib/curves/testOutlines'
import { parseCompositionLine } from '@/lib/glyph/glyphwikiComposition'

let ids = 0
const box = (x0: number, y0: number, x1: number, y1: number, isHole = false) =>
  makePath(
    isHole
      ? [on(x0, y0), on(x0, y1), on(x1, y1), on(x1, y0)]
      : [on(x0, y0), on(x1, y0), on(x1, y1), on(x0, y1)],
    true,
    `p${(ids += 1)}`
  )

// 口 in a square of `size`, with strokes of `x` and `y`.
const mouth = (
  left: number,
  low: number,
  size: number,
  { x, y }: { x: number; y: number }
): PathData[] => [
  box(left, low, left + size, low + size),
  box(left + x, low + y, left + size - x, low + size - y, true),
]
const beside = [box(0, 0, 60, 800), box(0, 700, 300, 740)]

const maps = new Map(
  [
    '鬼\t甶:32,20,174,105\t儿:23,110,183,182\t厶:97,91,171,159',
    '魅\t鬼:12,18,182,188\t未:95,16,183,163',
    '魁\t鬼:12,15,182,188\t斗:101,17,188,160',
    '魂\t云:14,40,76,158\t鬼:52,16,183,188',
    '云\t二:20,20,180,80\t厶:20,90,180,180',
    '林\t木:10,10,90,190\t木:100,10,190,190',
  ].map((line) => {
    const { target, parts } = parseCompositionLine(line)!
    return [target, parts] as const
  })
)

it('looks for a part first where the smallest one around it is', () => {
  const place = { x1: 95, y1: 90, x2: 170, y2: 160 }
  const list = (isDrawn: (character: string) => boolean) =>
    listLikelyHolders(maps, (part) => part, '魅', place, isDrawn)
  const all = list(() => true)
  expect(all.slice(0, 2).toSorted()).toEqual(['鬼', '魁'].toSorted())
  expect(all).not.toContain('林')
  expect(all).not.toContain('魅')
  expect(new Set(all).size).toBe(all.length)
  expect(list((character) => character === '魂')).toEqual(['魂'])
})

it('finds the part by its shape, whatever it weighs and wherever it is', () => {
  const part = mouth(500, 100, 300, { x: 42, y: 28 })
  const other = mouth(420, 60, 320, { x: 60, y: 40 })
  const found = findSamePart(part, [...beside, ...other])!
  expect(found.paths).toEqual(other)
  expect(found.weight).toMatchObject({ x: 60, y: 40 })
})

it('does not take what is another part or much larger', () => {
  const part = mouth(500, 100, 300, { x: 60, y: 40 })
  expect(findSamePart(part, beside)).toBeNull()
  expect(findSamePart(part, mouth(0, 0, 800, { x: 60, y: 40 }))).toBeNull()
  // 日 has one more.
  const [outer, hole] = mouth(0, 0, 300, { x: 60, y: 40 })
  const sun = [
    outer!,
    box(60, 40, 240, 130, true),
    box(60, 170, 240, 260, true),
  ]
  expect(findSamePart(part, sun)).toBeNull()
  expect(findSamePart(sun, [outer!, hole!])).toBeNull()
})

it('goes by at least three, those of its size before others', () => {
  const part = mouth(0, 0, 300, { x: 60, y: 40 })
  const as = (size: number, x: number) =>
    findSamePart(part, mouth(0, 0, size, { x, y: x }))!
  expect(averageSameParts([as(300, 50), as(300, 52)])).toBeNull()
  expect(averageSameParts([as(300, 50), as(300, 52), as(310, 54)])).toEqual({
    x: 52,
    y: 52,
  })
  const larger = Array.from({ length: 8 }, () => as(380, 80))
  const own = Array.from({ length: 8 }, () => as(300, 50))
  expect(averageSameParts([...larger, ...own])).toEqual({ x: 50, y: 50 })
})
