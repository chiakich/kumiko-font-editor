import { describe, expect, it } from 'vitest'
import type { PathData } from '@/domain'
import { fitPart } from '@/lib/components/partScaling'
import {
  findCrossings,
  hasNewCrossing,
} from '@/lib/components/partScaling/checks'
import { readOutline } from '@/lib/components/partScaling/outline'
import { findSharedColumns } from '@/lib/components/partScaling/straightLines'

type Spot = [x: number, y: number]

const contour = (id: string, spots: Spot[]): PathData => ({
  id,
  closed: true,
  nodes: spots.map(([x, y], index) => ({
    id: `n${index}`,
    x,
    y,
    kind: 'oncurve',
    segmentType: 'line',
  })),
})

// 十 with the triangle of a Song bar at its right end.
const CROSS: Spot[] = [
  [460, 0],
  [540, 0],
  [540, 400],
  [960, 400],
  [880, 500],
  [800, 430],
  [540, 430],
  [540, 800],
  [460, 800],
  [460, 430],
  [40, 430],
  [40, 400],
  [460, 400],
]
const SCALES: Array<[number, number]> = [
  [1.2, 1.2],
  [0.7, 0.7],
  [0.5, 1],
  [1, 1.2],
]
const resize = (paths: PathData[], scaleX: number, scaleY: number) =>
  fitPart(paths, {
    xMin: 40,
    xMax: 40 + 920 * scaleX,
    yMin: 0,
    yMax: 800 * scaleY,
  }).paths
const distinct = (values: number[]) => new Set(values).size

describe('a stroke that crosses another one', () => {
  it.each(SCALES)('stays straight at %s by %s', (scaleX, scaleY) => {
    const [{ nodes }] = resize([contour('c', CROSS)], scaleX, scaleY) as [
      PathData,
    ]
    const at = (axis: 'x' | 'y', ...indices: number[]) =>
      distinct(indices.map((index) => nodes[index]![axis]))
    expect(at('x', 0, 12, 9, 8)).toBe(1)
    expect(at('x', 1, 2, 6, 7)).toBe(1)
    expect(at('y', 10, 9, 6, 5)).toBe(1)
    expect(at('y', 11, 12, 2, 3)).toBe(1)
    // Each side may be rounded by half a unit.
    expect(Math.abs(nodes[1]!.x - nodes[0]!.x - 80)).toBeLessThanOrEqual(1)
    expect(Math.abs(nodes[10]!.y - nodes[11]!.y - 30)).toBeLessThanOrEqual(1)
  })

  it('stays in line as well when its halves are contours of their own', () => {
    const paths = [
      contour('stem', [
        [460, 0],
        [540, 0],
        [540, 800],
        [460, 800],
      ]),
      contour('left', [
        [40, 400],
        [470, 400],
        [470, 430],
        [40, 430],
      ]),
      contour('right', [
        [530, 400],
        [960, 400],
        [880, 500],
        [800, 430],
        [530, 430],
      ]),
    ]
    for (const [scaleX, scaleY] of SCALES) {
      const [, left, right] = resize(paths, scaleX, scaleY)
      expect(left!.nodes[0]!.y).toBe(right!.nodes[0]!.y)
      expect(left!.nodes[2]!.y).toBe(right!.nodes[4]!.y)
    }
  })
})

describe('findSharedColumns', () => {
  const heightsOf = (paths: PathData[], stemSize = 50) => {
    const columns = findSharedColumns(readOutline(paths), stemSize)
    return (node: number) => columns[node * 2 + 1]
  }

  it('leaves strokes apart that only happen to stand at one height', () => {
    // 凵 turned over: both feet end at zero, with white between them.
    const heightOf = heightsOf([
      contour('c', [
        [0, 0],
        [50, 0],
        [50, 300],
        [350, 300],
        [350, 0],
        [400, 0],
        [400, 350],
        [0, 350],
      ]),
    ])
    expect(heightOf(0)).toBe(heightOf(1))
    expect(heightOf(4)).toBe(heightOf(5))
    expect(heightOf(0)).not.toBe(heightOf(4))
  })

  it('takes a line together that is a unit off or has a node in it', () => {
    const heightOf = heightsOf([
      contour('c', [
        [0, 0],
        [200, 0],
        [400, 1],
        [400, 50],
        [0, 50],
      ]),
    ])
    expect(heightOf(0)).toBe(heightOf(2))
  })

  it('leaves a sloped bar free', () => {
    const heightOf = heightsOf([
      contour('c', [
        [0, 0],
        [400, 20],
        [400, 70],
        [0, 50],
      ]),
    ])
    expect(heightOf(0)).not.toBe(heightOf(1))
  })
})

describe('hasNewCrossing', () => {
  const crosses = (paths: PathData[]) =>
    hasNewCrossing(readOutline(paths).edges, new Set(), 10)
  const block = contour('block', [
    [0, 0],
    [300, 0],
    [300, 100],
    [0, 100],
  ])
  const strokeDownTo = (y: number) =>
    contour('stroke', [
      [100, y],
      [160, y + 4],
      [200, 400],
      [140, 400],
    ])

  it('lets strokes that touch overlap a little', () => {
    expect(
      findCrossings(readOutline([block, strokeDownTo(94)]).edges).size
    ).toBe(1)
    expect(crosses([block, strokeDownTo(94)])).toBe(false)
  })

  it.each([70, 30, -40])('reports a stroke that reaches in to %s', (y) => {
    expect(crosses([block, strokeDownTo(y)])).toBe(true)
  })

  it.each([
    [392, false],
    [401, false],
    [408, true],
  ])('reports a counter that cuts through its outline (%s)', (top, isCut) => {
    const outline = contour('outline', [
      [0, 0],
      [400, 0],
      [400, 400],
      [0, 400],
    ])
    const counter = contour('counter', [
      [107, 100],
      [107, top],
      [293, top],
      [293, 100],
    ])
    expect(crosses([outline, counter])).toBe(isCut)
  })

  it('reports a stroke that goes through a thin one', () => {
    const thin = contour('thin', [
      [0, 100],
      [300, 100],
      [300, 106],
      [0, 106],
    ])
    expect(crosses([thin, strokeDownTo(-40)])).toBe(true)
  })

  it('tells arms of one contour that meet from a twisted tail', () => {
    // The lower arm slants up, and its corner reaches the upper one.
    const arms = contour('arms', [
      [0, 0],
      [300, 100],
      [280, 156],
      [50, 80],
      [50, 150],
      [300, 150],
      [300, 200],
      [0, 200],
    ])
    expect(findCrossings(readOutline([arms]).edges).size).toBe(2)
    expect(crosses([arms])).toBe(false)

    const tail = contour('tail', [
      [0, 0],
      [300, 0],
      [300, 60],
      [150, 60],
      [-200, 3],
      [-200, 10],
    ])
    expect(findCrossings(readOutline([tail]).edges).size).toBe(1)
    expect(crosses([tail])).toBe(true)
  })
})
