import { describe, expect, it } from 'vitest'
import type { PathData, PathNode } from '@/domain'
import { makePath, off, on, quad } from '@/lib/curves/testOutlines'
import { listTouchedShapes } from '@/lib/glyph/touchedShapes'

const box = (
  id: string,
  [x0, y0, x1, y1]: [number, number, number, number],
  isHole = false
) => {
  const nodes = [on(x0, y0), on(x1, y0), on(x1, y1), on(x0, y1)]
  return makePath(isHole ? nodes.reverse() : nodes, true, id)
}
const touched = (
  paths: PathData[],
  [xMin, yMin, xMax, yMax]: [number, number, number, number]
) =>
  listTouchedShapes(paths, { xMin, yMin, xMax, yMax }).map((shape) =>
    shape.map(({ id }) => id)
  )

describe('listTouchedShapes', () => {
  const ring = [
    box('outer', [0, 0, 300, 300]),
    box('hole', [100, 100, 200, 200], true),
  ]

  it('finds contours without any point in the box', () => {
    const bars = [box('a', [0, 0, 500, 40]), box('b', [0, 100, 500, 140])]
    expect(touched(bars, [200, 20, 210, 120])).toEqual([['a'], ['b']])
    expect(touched(bars, [200, 50, 210, 90])).toEqual([])
  })

  it('takes holes along, but is not touched from within one', () => {
    expect(touched(ring, [40, 40, 50, 50])).toEqual([['outer', 'hole']])
    expect(touched(ring, [140, 140, 150, 150])).toEqual([])
    expect(touched(ring, [140, 140, 250, 150])).toEqual([['outer', 'hole']])
  })

  it('goes by the curve and not by its handles', () => {
    const arch = makePath(
      [on(0, 0), off(0, 400), off(300, 400), on(300, 0)],
      true,
      'arch'
    )
    expect(touched([arch], [100, 320, 200, 380])).toEqual([])
    expect(touched([arch], [100, 280, 200, 380])).toEqual([['arch']])
  })

  it('reads TrueType contours and those without points', () => {
    const round = (nodes: PathNode[]) => makePath(nodes, true, 'round')
    const drop = round([on(0, 0), off(0, 200), off(200, 200), quad(200, 0)])
    expect(touched([drop], [90, 140, 110, 160])).toEqual([['round']])
    expect(touched([drop], [0, 190, 10, 200])).toEqual([])
    const handles = round([off(0, 0), off(200, 0), off(200, 200), off(0, 200)])
    expect(touched([handles], [95, 95, 105, 105])).toEqual([['round']])
    expect(touched([handles], [0, 0, 5, 5])).toEqual([])
  })

  it('touches an open path only at its line', () => {
    const open = makePath([on(0, 0), on(300, 0), on(300, 300)], false, 'open')
    expect(touched([open], [290, 100, 310, 110])).toEqual([['open']])
    expect(touched([open], [200, 100, 210, 110])).toEqual([])
    // Nothing is drawn between its ends.
    expect(touched([open], [90, 90, 110, 110])).toEqual([])
  })
})
