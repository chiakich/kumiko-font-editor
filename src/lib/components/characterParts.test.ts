import { describe, expect, it } from 'vitest'
import { makePath, on } from '@/lib/curves/testOutlines'
import { findPartsOf } from '@/lib/components/characterParts'
import type { GlyphwikiPartPlacement } from '@/lib/glyph/glyphwikiComposition'

const box = (
  id: string,
  [x0, y0, x1, y1]: [number, number, number, number],
  isHole = false
) => {
  const nodes = [on(x0, y0), on(x1, y0), on(x1, y1), on(x0, y1)]
  return makePath(isHole ? nodes.reverse() : nodes, true, id)
}
const part = (
  char: string,
  [x1, y1, x2, y2]: [number, number, number, number]
): GlyphwikiPartPlacement => ({ char, box: { x1, y1, x2, y2 }, variant: null })

const COMPOSITION = new Map([
  ['湖', [part('氵', [11, 20, 60, 184]), part('胡', [61, 15, 177, 188])]],
  ['胡', [part('古', [10, 20, 95, 180]), part('月', [105, 20, 190, 180])]],
  ['國', [part('囗', [10, 10, 190, 190]), part('或', [40, 40, 160, 160])]],
])
const FRAME = { advanceWidth: 1000, verticalBox: { top: 880, bottom: -120 } }

// Drops, 古 with its counter, and 月.
const LAKE = [
  box('drop1', [60, 600, 280, 780]),
  box('drop2', [60, -40, 280, 400]),
  box('old', [320, -40, 580, 780]),
  box('oldHole', [380, 20, 520, 300], true),
  box('moon1', [640, 300, 880, 780]),
  box('moon2', [640, -40, 880, 260]),
]
const find = (id: string, paths = LAKE, character = '湖') =>
  findPartsOf(
    paths.filter((path) => path.id === id),
    paths,
    character,
    COMPOSITION,
    FRAME
  ).map(({ char, paths: own }) => [char, own.map((path) => path.id)])

describe('findPartsOf', () => {
  it('finds the part of a contour and the smaller one in it', () => {
    expect(find('drop1')).toEqual([['氵', ['drop1', 'drop2']]])
    expect(find('oldHole')).toEqual([
      ['胡', ['old', 'oldHole', 'moon1', 'moon2']],
      ['古', ['old', 'oldHole']],
    ])
    expect(find('moon2').at(-1)).toEqual(['月', ['moon1', 'moon2']])
  })

  it('tells an enclosure from what is in it', () => {
    const country = [
      box('frame', [50, -70, 950, 830]),
      box('frameHole', [120, 0, 880, 760], true),
      box('inside', [250, 130, 750, 640]),
    ]
    expect(find('frame', country, '國')).toEqual([
      ['囗', ['frame', 'frameHole']],
    ])
    expect(find('inside', country, '國')).toEqual([['或', ['inside']]])
  })

  it('offers nothing when parts are drawn as one or missing', () => {
    const merged = [LAKE[0]!, box('all', [60, -40, 880, 400])]
    expect(find('drop1', merged)).toEqual([])
    expect(find('drop1', LAKE.slice(0, 2))).toEqual([])
    expect(find('drop1', LAKE, '一')).toEqual([])
    expect(find('gone')).toEqual([])
  })

  it('offers no part for contours of two of them', () => {
    const found = findPartsOf(
      [LAKE[0]!, LAKE[4]!],
      LAKE,
      '湖',
      COMPOSITION,
      FRAME
    )
    expect(found).toEqual([])
  })
})
