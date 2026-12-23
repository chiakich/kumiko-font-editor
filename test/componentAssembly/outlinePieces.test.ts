import { describe, expect, it } from 'vitest'
import type { PathData, PathNode } from '@/domain'
import { getPathsBounds } from '@/lib/components/componentAssembly'
import { cutOutline } from '@/lib/components/outlineCut'
import {
  editPieces,
  listPieces,
  measurePiece,
} from '@/lib/components/outlinePieces'

type Corner = [x: number, y: number]

const outline = (id: string, corners: Corner[]): PathData => ({
  id,
  closed: true,
  nodes: corners.map(([x, y], index) => ({
    id: `${id}${index}`,
    x,
    y,
    kind: 'oncurve',
    segmentType: 'line',
  })),
})

const bar = (
  id: string,
  [xMin, yMin, xMax, yMax]: [number, number, number, number]
) =>
  outline(id, [
    [xMin, yMin],
    [xMax, yMin],
    [xMax, yMax],
    [xMin, yMax],
  ])

const hole = (path: PathData): PathData => ({
  ...path,
  nodes: [...path.nodes].reverse(),
})

const areaOf = (paths: PathData[]) =>
  paths.reduce(
    (total, { nodes }) =>
      total +
      nodes.reduce((sum, node, index) => {
        const next = nodes[(index + 1) % nodes.length]!
        return sum + node.x * next.y - next.x * node.y
      }, 0) /
        2,
    0
  )

const mouth = [
  bar('outer', [100, 100, 500, 500]),
  hole(bar('inner', [160, 160, 440, 440])),
]
const stroke = bar('stroke', [600, 0, 660, 700])

describe('cutOutline', () => {
  it('cuts a stroke off without losing ink', () => {
    // A cross whose right arm is cut off.
    const cross = outline('cross', [
      [0, 40],
      [40, 40],
      [40, 0],
      [60, 0],
      [60, 40],
      [200, 40],
      [200, 60],
      [60, 60],
      [60, 100],
      [40, 100],
      [40, 60],
      [0, 60],
    ])
    const parts = cutOutline([cross], { x: 70, y: 20 }, { x: 70, y: 80 })!
    expect(parts).toHaveLength(2)
    expect(areaOf(parts)).toBeCloseTo(areaOf([cross]), -1)
    expect(parts.map((part) => getPathsBounds([part])!.xMax).sort()).toEqual([
      200, 70,
    ])
  })

  it('opens a ring when only one side is cut', () => {
    const parts = cutOutline(mouth, { x: 300, y: 50 }, { x: 300, y: 200 })!
    expect(parts).toHaveLength(1)
    expect(areaOf(parts)).toBeCloseTo(areaOf(mouth), -1)
  })

  it('cuts a ring in two', () => {
    const parts = cutOutline(mouth, { x: 300, y: 50 }, { x: 300, y: 600 })!
    expect(parts).toHaveLength(2)
    expect(areaOf(parts)).toBeCloseTo(areaOf(mouth), -1)
  })

  it.each(['cubic', 'quadratic'] as const)(
    'keeps the kind of %s curves',
    (segmentType) => {
      const handle = (x: number, y: number): PathNode => ({
        id: `h${x}${y}`,
        x,
        y,
        kind: 'offcurve',
      })
      const drop: PathData = {
        id: 'drop',
        closed: true,
        nodes: [
          { id: 'a', x: 0, y: 0, kind: 'oncurve', segmentType: 'line' },
          handle(100, 0),
          handle(100, 200),
          { id: 'b', x: 0, y: 200, kind: 'oncurve', segmentType },
        ],
      }
      const parts = cutOutline([drop], { x: -10, y: 100 }, { x: 200, y: 100 })!
      expect(parts).toHaveLength(2)
      const kinds = parts.flatMap(({ nodes }) =>
        nodes.flatMap((node) =>
          node.kind === 'oncurve' ? node.segmentType : []
        )
      )
      expect(new Set(kinds)).toEqual(new Set(['line', segmentType]))
    }
  )

  // An arm that leaves a stem at x = 60, cut exactly from corner to corner.
  const arm = outline('arm', [
    [40, 0],
    [60, 0],
    [60, 40],
    [200, 40],
    [200, 60],
    [60, 60],
    [60, 100],
    [40, 100],
  ])
  const above = { x: 60, y: 80 }
  const below = { x: 60, y: 20 }

  it.each([
    ['up', below, above],
    ['down', above, below],
  ])('cuts from corner to corner, going %s', (_, from, to) => {
    for (const shape of [arm, hole(arm)]) {
      const parts = cutOutline([shape], from, to)!
      expect(parts.map((part) => getPathsBounds([part])!.xMin).sort()).toEqual([
        40, 60,
      ])
      expect(areaOf(parts)).toBe(areaOf([shape]))
      for (const { nodes } of parts) {
        expect(new Set(nodes.map(({ x, y }) => `${x},${y}`)).size).toBe(
          nodes.length
        )
      }
    }
  })

  it('cuts nothing off along an edge', () => {
    for (const [from, to] of [
      [500, 800],
      [800, 500],
    ]) {
      expect(
        cutOutline([stroke], { x: from!, y: 700 }, { x: to!, y: 700 })
      ).toBeNull()
    }
  })

  it('refuses a line from ink to ink', () => {
    const prongs = outline('prongs', [
      [0, 0],
      [100, 0],
      [100, 100],
      [80, 100],
      [80, 20],
      [20, 20],
      [20, 100],
      [0, 100],
    ])
    for (const shape of [prongs, hole(prongs)]) {
      expect(cutOutline([shape], { x: 10, y: 60 }, { x: 90, y: 60 })).toBeNull()
    }
  })

  it('refuses a line that misses the ink or ends in it', () => {
    expect(cutOutline([stroke], { x: 0, y: 0 }, { x: 100, y: 100 })).toBeNull()
    expect(
      cutOutline([stroke], { x: 500, y: 100 }, { x: 630, y: 100 })
    ).toBeNull()
  })
})

describe('editPieces', () => {
  const paths = [mouth[0]!, stroke, mouth[1]!]

  it('counts an outline and its holes as one piece', () => {
    expect(listPieces(paths).map((piece) => piece.map(({ id }) => id))).toEqual(
      [['outer', 'inner'], ['stroke']]
    )
  })

  it('removes and moves pieces by their first numbers', () => {
    const { paths: edited } = editPieces(paths, [
      { piece: 0, isRemoved: true },
      { piece: 1, shift: { x: 10, y: -20 } },
    ])
    expect(edited).toHaveLength(1)
    expect(getPathsBounds(edited)).toEqual({
      xMin: 610,
      yMin: -20,
      xMax: 670,
      yMax: 680,
    })
  })

  it('resizes a piece without changing its strokes', () => {
    const box = { xMin: 100, yMin: 100, xMax: 800, yMax: 500 }
    const { paths: edited } = editPieces(paths, [{ piece: 0, box }])
    const [ring] = listPieces(edited)
    expect(getPathsBounds(ring!)).toEqual(box)
    expect(getPathsBounds([ring![1]!])).toEqual({
      xMin: 160,
      yMin: 160,
      xMax: 740,
      yMax: 440,
    })
  })

  it('places a piece by its curve, not by its handles', () => {
    const node = (x: number, y: number, kind: PathNode['kind']) =>
      ({ id: `${x}${y}`, x, y, kind }) as PathNode
    const bulge: PathData = {
      id: 'bulge',
      closed: true,
      nodes: [
        node(0, 0, 'oncurve'),
        node(100, 0, 'offcurve'),
        node(100, 200, 'offcurve'),
        { ...node(0, 200, 'oncurve'), segmentType: 'cubic' } as PathNode,
      ],
    }
    const box = measurePiece([bulge])
    expect(box.xMax).toBeCloseTo(75, 0)
    const { paths: edited } = editPieces(
      [bulge],
      [{ piece: 0, box: { ...box, yMax: 203 } }]
    )
    expect(measurePiece(edited).xMax).toBeCloseTo(75, -1)
    expect(measurePiece(edited).yMax).toBeCloseTo(203, 0)
  })

  it('takes the handles along with a point', () => {
    const curve: PathData = {
      id: 'curve',
      closed: true,
      nodes: [
        { id: 'a', x: 0, y: 0, kind: 'oncurve', segmentType: 'line' },
        { id: 'h', x: 50, y: 0, kind: 'offcurve' },
        { id: 'i', x: 100, y: 50, kind: 'offcurve' },
        { id: 'b', x: 100, y: 100, kind: 'oncurve', segmentType: 'cubic' },
        { id: 'c', x: 0, y: 100, kind: 'oncurve', segmentType: 'line' },
      ],
    }
    const { paths: edited, issues } = editPieces(
      [curve],
      [{ piece: 0, points: [{ point: 3, x: 120, y: 110 }] }]
    )
    expect(edited[0]!.nodes.map(({ x, y }) => [x, y])).toEqual([
      [0, 0],
      [50, 0],
      [120, 60],
      [120, 110],
      [0, 100],
    ])
    expect(issues.get(0)).toEqual([])
  })

  it('notices points that turn an outline inside out', () => {
    const { issues } = editPieces(
      [stroke],
      [
        {
          piece: 0,
          points: [
            { point: 1, x: 500, y: 0 },
            { point: 2, x: 500, y: 700 },
          ],
        },
      ]
    )
    expect(issues.get(0)).toContain('flippedContour')
  })

  it('says which cut missed', () => {
    const { missedCuts, paths: edited } = editPieces(paths, [
      {
        piece: 1,
        cut: [
          { x: 0, y: 900 },
          { x: 900, y: 900 },
        ],
      },
    ])
    expect(missedCuts).toEqual([1])
    expect(areaOf(edited)).toBe(areaOf(paths))
  })
})
