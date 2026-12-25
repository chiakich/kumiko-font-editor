import { expect, it } from 'vitest'
import type { PathNode } from '@/domain'
import { makeInkTest } from '@/lib/corners/ink'
import { directionOf, distance, turnBetween } from '@/lib/curves/bezier'
import {
  findFollowingCurves,
  followMove,
  type MovedContour,
  type OutlinePoint,
} from '@/lib/curves/followMove'

const on = (x: number, y: number, smooth = false): OutlinePoint => ({
  x,
  y,
  isHandle: false,
  smooth,
})
const off = (x: number, y: number): OutlinePoint => ({ x, y, isHandle: true })

// Alone in the glyph unless other contours are given.
const outline = (
  points: OutlinePoint[],
  closed = true,
  others: OutlinePoint[][] = []
): MovedContour => {
  const [own, ...rest] = [points, ...others].map((contour, index) => ({
    id: String(index),
    closed: true,
    nodes: contour.map(({ x, y, isHandle }, at): PathNode => {
      const node = { id: String(at), x, y }
      return isHandle
        ? { ...node, kind: 'offcurve' }
        : { ...node, kind: 'oncurve', segmentType: 'cubic' }
    }),
  }))
  return {
    points,
    closed,
    hasInk: makeInkTest([own!, ...rest]),
    isWithin: makeInkTest([own!]),
  }
}

// A stroke down to the left, with its end at 3 and 4.
const STROKE = outline([
  on(400, 800),
  off(400, 550),
  off(300, 300),
  on(100, 100),
  on(130, 50),
  off(360, 270),
  off(470, 540),
  on(470, 800),
])
const CORNERS = { isSmoothFar: false, isSmooth: false }
const read = (contour: MovedContour, ...moved: number[]) =>
  findFollowingCurves(contour, (index) => moved.includes(index))
const turnAtFarEnd = (contour: MovedContour, by: { x: number; y: number }) =>
  read(contour, 3, 4).curves.map((curve) => {
    const start = contour.points[curve.stays]!
    const [handle] = followMove(contour.points, curve, by)
    return turnBetween(
      directionOf(start, contour.points[curve.handles[0]!]!),
      directionOf(start, handle!)
    )
  })

it('finds the curves from the points that move to those that stay', () => {
  const { curves, isStrokeEnd } = read(STROKE, 3, 4)
  expect(curves).toEqual([
    { stays: 0, handles: [1, 2], moves: 3, ...CORNERS },
    { stays: 7, handles: [6, 5], moves: 4, ...CORNERS },
  ])
  expect(isStrokeEnd).toBe(true)
})

it('takes only what ends a stroke for the end of one', () => {
  // One corner of the end, one end of an open line, a side, two ends at once.
  expect(read(STROKE, 3).isStrokeEnd).toBe(false)
  expect(read({ ...STROKE, closed: false }, 3, 4).isStrokeEnd).toBe(true)
  expect(read({ ...STROKE, closed: false }, 7).isStrokeEnd).toBe(false)
  expect(read(STROKE, 0, 3).isStrokeEnd).toBe(false)
  const circle = outline([
    on(0, 50, true),
    off(0, 80),
    off(20, 100),
    on(50, 100, true),
    off(80, 100),
    off(100, 80),
    on(100, 50, true),
    off(100, 20),
    off(80, 0),
    on(50, 0, true),
    off(20, 0),
    off(0, 20),
  ])
  expect(read(circle, 3).isStrokeEnd).toBe(false)
  expect(read(circle, 3).curves).toHaveLength(2)
  expect(read(circle, 0, 3, 6, 9).curves).toEqual([])
  // A pointed end is one point.
  const pointed = [...STROKE.points]
  pointed.splice(4, 1)
  expect(read(outline(pointed), 3).isStrokeEnd).toBe(true)
})

it('knows a gap between strokes from a tip', () => {
  // A stroke from which another one goes off to the left, with a gap below.
  const parting = [
    on(300, 800),
    off(300, 500),
    off(200, 200),
    on(0, 0),
    on(100, 0),
    off(280, 200),
    off(330, 400),
    on(340, 560),
    off(360, 400),
    off(420, 200),
    on(600, 0),
    on(700, 0),
    off(480, 200),
    off(400, 500),
    on(400, 800),
  ]
  expect(read(outline(parting), 7).curves).toHaveLength(2)
  expect(read(outline(parting), 7).isStrokeEnd).toBe(false)
  // Neither when another contour lies over the gap.
  const over = [on(200, 100), on(500, 100), on(500, 600), on(200, 600)]
  expect(read(outline(parting, true, [over]), 7).isStrokeEnd).toBe(false)
  // In a hole, the narrow end is white and what points into it is ink.
  const tip = [
    on(400, 800),
    off(400, 550),
    off(300, 300),
    on(100, 100),
    off(360, 270),
    off(470, 540),
    on(470, 800),
  ]
  const frame = [on(0, 0), on(900, 0), on(900, 1000), on(0, 1000)]
  const hole = (points: OutlinePoint[]) =>
    read(outline(points, true, [frame]), 3).isStrokeEnd
  expect(hole(tip)).toBe(true)
  expect(hole(tip.toReversed())).toBe(false)
  const window = [on(50, 800), on(50, 50), on(850, 50), on(850, 800)]
  const into = [...tip.slice(0, 7), ...window.toReversed()]
  expect(read(outline(into, true, [frame]), 3).isStrokeEnd).toBe(true)
})

it('stretches along the start of the curve and across it', () => {
  const { curves } = read(STROKE, 3, 4)
  // Twice as low, no wider.
  const [far, near] = followMove(STROKE.points, curves[0]!, { x: 0, y: -350 })
  expect(far!.x).toBe(400)
  expect(far!.y).toBeCloseTo(425, -1)
  expect(near!.x).toBeCloseTo(300, -1)
  expect(near!.y).toBeCloseTo(50, -1)
  // Wider, no lower.
  const wider = followMove(STROKE.points, curves[0]!, { x: -90, y: 0 })
  expect(wider[0]!.x).toBe(400)
  expect(wider[0]!.y).toBeCloseTo(550, -1)
  expect(wider[1]!.x).toBeLessThan(290)
  expect(wider[1]!.y).toBeCloseTo(300, -1)
  expect(followMove(STROKE.points, curves[0]!, { x: 0, y: 0 })).toEqual([
    { index: 1, x: 400, y: 550 },
    { index: 2, x: 300, y: 300 },
  ])
})

it('keeps the direction at the far point, however it slants', () => {
  for (const slant of [-37, 0, 13, 61]) {
    const points = STROKE.points.map((point) => ({
      ...point,
      x: Math.round(point.x + (point.y * slant) / 100),
    }))
    for (const by of [
      { x: -40, y: -40 },
      { x: 23, y: 7 },
      { x: -80, y: 30 },
      { x: 300, y: 500 },
    ]) {
      const turns = turnAtFarEnd(outline(points), by)
      for (const turn of turns) expect(turn).toBeLessThan(0.6)
    }
  }
})

it('leaves the handle of a smooth point in line with its other side', () => {
  const points = STROKE.points.map((point, index) =>
    index === 3 ? { ...point, smooth: true } : point
  )
  const { curves } = read(outline(points), 3, 4)
  expect(curves.map(({ isSmooth }) => isSmooth)).toEqual([true, false])
  const by = { x: -50, y: -20 }
  expect(followMove(points, curves[0]!, by)[1]).toMatchObject({
    x: 250,
    y: 280,
  })
})

it('turns a round end with the stroke', () => {
  const points = [
    on(400, 800),
    off(400, 550),
    off(300, 300),
    on(100, 100, true),
    off(80, 80),
    off(120, 40),
    on(140, 60, true),
    off(370, 280),
    off(470, 540),
    on(470, 800),
  ]
  const { curves, isStrokeEnd } = read(outline(points), 3, 6)
  expect(isStrokeEnd).toBe(true)
  expect(curves.map(({ behind }) => behind)).toEqual([4, 5])
  for (const by of [
    { x: -60, y: 60 },
    { x: 60, y: -60 },
  ]) {
    for (const curve of curves) {
      const placed = followMove(points, curve, by)
      const [near, behind] = placed.slice(-2)
      const end = {
        x: points[curve.moves]!.x + by.x,
        y: points[curve.moves]!.y + by.y,
      }
      expect(
        turnBetween(directionOf(near!, end), directionOf(end, behind!))
      ).toBeLessThan(0.8)
      expect(
        turnBetween(
          directionOf(near!, end),
          directionOf(points[curve.handles.at(-1)!]!, points[curve.moves]!)
        )
      ).toBeGreaterThan(4)
    }
  }
})

it('spreads the move over the handles of a quadratic curve', () => {
  const points = [
    on(400, 800),
    off(400, 600),
    off(380, 400),
    off(260, 220),
    on(100, 100),
  ]
  const curve = read(outline(points, false), 4).curves[0]!
  const places = followMove(points, curve, { x: 0, y: -100 })
  expect(places[0]!.x).toBe(400)
  expect(places[0]!.y).toBeCloseTo(570, -1)
  const down = places.map(({ y }, index) => points[index + 1]!.y - y)
  expect(down).toEqual([...down].sort((a, b) => a - b))
  expect(down[2]).toBeLessThan(100)
})

it('keeps both directions of a curve with one handle between smooth points', () => {
  const points = [on(0, 0, true), off(0, 100), on(100, 100, true)]
  const curve = {
    stays: 0,
    handles: [1],
    moves: 2,
    isSmoothFar: true,
    isSmooth: true,
  }
  const place = (x: number, y: number) => followMove(points, curve, { x, y })
  expect(place(10, 20)).toEqual([{ index: 1, x: 0, y: 120 }])
  // Not when the curve would become another one.
  const [far] = place(0, -80)
  expect(far!.x).toBe(0)
  expect(far!.y).toBeGreaterThan(30)
})

it('never turns a single handle around, however flat the curve', () => {
  for (const bend of [2, 8, 30, 90]) {
    const points = [on(0, 0, true), off(150, bend), on(200, 0, true)]
    for (const isSmoothFar of [true, false]) {
      for (const isSmooth of [true, false]) {
        for (const [x, y] of [
          [0, 60],
          [0, -60],
          [-60, 0],
          [80, 20],
        ] as const) {
          const [handle] = followMove(
            points,
            { stays: 0, handles: [1], moves: 2, isSmoothFar, isSmooth },
            { x, y }
          )
          const end = { x: 200 + x, y }
          const turns = [
            turnBetween(
              directionOf(points[0]!, handle!),
              directionOf(points[0]!, points[1]!)
            ),
            turnBetween(
              directionOf(end, handle!),
              directionOf(points[2]!, points[1]!)
            ),
          ]
          expect(Math.max(...turns)).toBeLessThan(75)
        }
      }
    }
  }
})

it('does not give a direction to a handle that lies on its point', () => {
  const points = [on(0, 0), off(0, 0), off(60, 100), on(100, 200)]
  const curve = {
    stays: 0,
    handles: [1, 2],
    moves: 3,
    isSmoothFar: true,
    isSmooth: false,
  }
  const [far] = followMove(points, curve, { x: 50, y: 20 })
  expect(distance(far!, points[0]!)).toBe(0)
})
