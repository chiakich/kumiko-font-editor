import { describe, expect, it } from 'vitest'
import type { PathData, PathNode } from '@/domain'
import {
  getPathsBounds,
  type AlignTransform,
} from '@/lib/components/componentAssembly'
import {
  findSelectedPart,
  moveWholePart,
  readScaling,
  resizePart,
  scalePaths,
} from '@/lib/components/partResize'
import { measureStemWidths } from '@/lib/components/partScaling/stems'

const contour = (
  id: string,
  points: Array<[number, number, 'off'?]>,
  closed = true
): PathData => ({
  id,
  closed,
  nodes: points.map(
    ([x, y, kind], index): PathNode => ({
      id: `n${index}`,
      x,
      y,
      ...(kind
        ? { kind: 'offcurve' as const }
        : { kind: 'oncurve' as const, segmentType: 'line' as const }),
    })
  ),
})

const bar = (
  id: string,
  xMin: number,
  yMin: number,
  xMax: number,
  yMax: number
) =>
  contour(id, [
    [xMin, yMin],
    [xMax, yMin],
    [xMax, yMax],
    [xMin, yMax],
  ])

const reversed = (path: PathData) => ({
  ...path,
  nodes: [...path.nodes].reverse(),
})

// 日: stems of 60, bars of 30.
const sun = () => [
  bar('outer', 100, 0, 500, 700),
  reversed(bar('lower', 160, 30, 440, 335)),
  reversed(bar('upper', 160, 365, 440, 670)),
]

const keysOf = (paths: PathData[]) =>
  paths.flatMap((path) => path.nodes.map((node) => `${path.id}:${node.id}`))

const scaling = (
  scaleX: number,
  scaleY = 1,
  offsetX = 0,
  offsetY = 0
): AlignTransform => ({ scaleX, scaleY, offsetX, offsetY })

describe('findSelectedPart', () => {
  it('takes contours whose points are all selected, without their handles', () => {
    const curve = contour('curve', [
      [0, 0],
      [50, 80, 'off'],
      [100, 0],
    ])
    expect(findSelectedPart([curve], ['curve:n0', 'curve:n2'])).toEqual({
      paths: [curve],
      blocker: null,
      hasWholeContour: true,
    })
    expect(findSelectedPart([curve], ['curve:n0', 'curve:n1']).blocker).toBe(
      'partial'
    )
  })

  it('needs every handle of a TrueType contour without points', () => {
    const blob = contour('blob', [
      [0, 0, 'off'],
      [90, 0, 'off'],
      [90, 90, 'off'],
    ])
    expect(findSelectedPart([blob], ['blob:n0', 'blob:n1']).blocker).toBe(
      'partial'
    )
    expect(findSelectedPart([blob], keysOf([blob])).blocker).toBeNull()
  })

  it('says when a path is open', () => {
    const line = contour(
      'line',
      [
        [0, 0],
        [90, 0],
      ],
      false
    )
    const paths = [...sun(), line]
    expect(findSelectedPart(paths, keysOf(paths)).blocker).toBe('open')
    expect(findSelectedPart(paths, keysOf(sun())).blocker).toBeNull()
  })
})

describe('readScaling', () => {
  it.each([
    scaling(0.5, 1.4, 30, -20),
    scaling(-1.2, 1, 600),
    scaling(1, 1, 0, 40),
  ])('finds what moved the points: %o', (expected) => {
    const before = sun().flatMap((path) => path.nodes)
    const after = scalePaths(sun(), expected).flatMap((path) => path.nodes)
    const found = readScaling(before, after)
    for (const key of Object.keys(expected) as Array<keyof AlignTransform>) {
      expect(found[key]).toBeCloseTo(expected[key], 6)
    }
  })

  it('does not divide by the width of a vertical line', () => {
    const points = [
      { x: 10, y: 0 },
      { x: 10, y: 50 },
    ]
    const moved = points.map(({ x, y }) => ({ x: x + 5, y: y * 2 }))
    expect(readScaling(points, moved)).toEqual(scaling(1, 2, 5, 0))
  })
})

describe('resizePart', () => {
  it('fills the scaled box and keeps the stems', () => {
    const { paths, note } = resizePart(sun(), scaling(0.7, 1.2, 40, 10))
    expect(getPathsBounds(paths)).toEqual({
      xMin: 110,
      xMax: 390,
      yMin: 10,
      yMax: 850,
    })
    expect(measureStemWidths(paths)).toEqual({ x: 60, y: 30 })
    expect(note).toBeNull()
  })

  it('keeps node ids and order', () => {
    const { paths } = resizePart(sun(), scaling(0.7))
    expect(keysOf(paths)).toEqual(keysOf(sun()))
  })

  it('mirrors when the box is pulled over itself', () => {
    const { paths } = resizePart(sun(), scaling(-0.7, 1, 600))
    expect(getPathsBounds(paths)).toMatchObject({ xMin: 250, xMax: 530 })
    expect(measureStemWidths(paths)).toEqual({ x: 60, y: 30 })
    expect(paths[0]!.nodes[0]!.x).toBe(530)
  })

  it('lands on the grid of a high zoom as a whole', () => {
    const { paths } = resizePart(sun(), scaling(0.713), 10)
    const bounds = getPathsBounds(paths)!
    expect([bounds.xMin % 10, bounds.xMax % 10]).toEqual([0, 0])
    expect(measureStemWidths(paths)).toEqual({ x: 60, y: 30 })
  })

  it('leaves bars at their height when only the width changes', () => {
    // 又-like: a bar above crossing slants, which pull on each other.
    const part = [
      bar('bar', 0, 600, 600, 640),
      contour('left', [
        [500, 610],
        [560, 610],
        [80, 0],
        [0, 0],
      ]),
      contour('right', [
        [60, 610],
        [130, 610],
        [640, 0],
        [540, 0],
      ]),
    ]
    const { paths } = resizePart(part, scaling(0.6))
    const heights = (path: PathData) => path.nodes.map(({ y }) => y)
    expect(heights(paths[0]!)).toEqual(heights(part[0]!))
  })

  it('scales plainly and says so where the strokes do not fit', () => {
    const tight = scaling(0.1)
    expect(resizePart(sun(), tight)).toEqual({
      paths: scalePaths(sun(), tight),
      note: 'noRoom',
    })
  })

  it('asks for a look when strokes had to get thinner', () => {
    const { paths, note } = resizePart(sun(), scaling(0.33))
    expect(note).toBe('check')
    // Plainly scaled stems would be 20.
    expect(measureStemWidths(paths)!.x).toBeGreaterThan(35)
  })

  it('stays silent for shapes that have no strokes to keep', () => {
    const block = [bar('block', 0, 0, 100, 100)]
    expect(resizePart(block, scaling(1.5, 1.5)).note).toBeNull()
  })

  it('does not fit what only moves or flips', () => {
    const moved = scaling(-1, 1, 600, 30)
    expect(resizePart(sun(), moved).paths).toEqual(scalePaths(sun(), moved))
  })

  it('says when an outline is too large', () => {
    const comb = Array.from({ length: 501 }, (_, index) =>
      bar(`tooth-${index}`, index * 40, 0, index * 40 + 20, 700)
    )
    expect(resizePart(comb, scaling(0.8)).note).toBe('tooLarge')
  })
})

describe('moveWholePart', () => {
  const curve = contour('curve', [
    [0, 0],
    [50, 80, 'off'],
    [100, 0],
  ])
  const points = [curve.nodes[0]!, curve.nodes[2]!]
  const wider = [
    { x: 0, y: 0 },
    { x: 200, y: 0 },
  ]

  it('takes along handles that are not selected', () => {
    const part = findSelectedPart([curve], ['curve:n0', 'curve:n2'])
    const moved = moveWholePart(part, points, wider, false)
    expect(moved!.paths[0]!.nodes.map(({ x }) => x)).toEqual([0, 100, 200])
  })

  it('leaves a selection of single points alone', () => {
    const part = findSelectedPart([curve], ['curve:n0'])
    expect(moveWholePart(part, points, wider, true)).toBeNull()
  })
})
