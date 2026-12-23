import type { StrokeNode } from '@/domain'
import {
  distance,
  directionOf,
  mix,
  turnBetween,
  type Point,
} from '@/lib/curves/bezier'
import { fitFreehand } from '@/lib/strokes/fitFreehand'
import { listPointIndices, moveLinePoint } from '@/lib/strokes/strokeLine'

const SHARP_TURN = 50
// How far from level or upright a line drawn by hand still means it.
const LEVEL_SLOPE = Math.tan((5 * Math.PI) / 180)

export const straightenPoint = (point: Point, from: Point): Point => {
  const across = Math.abs(point.x - from.x)
  const up = Math.abs(point.y - from.y)
  if (up <= across * LEVEL_SLOPE) return { x: point.x, y: from.y }
  if (across <= up * LEVEL_SLOPE) return { x: from.x, y: point.y }
  return point
}

const placeEvenly = (points: Point[], step: number): Point[] => {
  const places = [points[0]!]
  let left = step
  for (let index = 1; index < points.length; index += 1) {
    let from = points[index - 1]!
    const to = points[index]!
    let length = distance(from, to)
    while (length >= left) {
      from = mix(from, to, left / length)
      places.push(from)
      length = distance(from, to)
      left = step
    }
    left -= length
  }
  const end = points.at(-1)!
  if (places.length > 1 && distance(places.at(-1)!, end) < step / 2) {
    places.pop()
  }
  return [...places, end]
}

const WINDOW = 3

const findCorners = (points: Point[]): number[] => {
  const turnAt = (index: number) =>
    turnBetween(
      directionOf(points[index - WINDOW]!, points[index]!),
      directionOf(points[index]!, points[index + WINDOW]!)
    )
  const corners: number[] = []
  let best: { index: number; turn: number } | null = null
  for (let index = WINDOW; index < points.length - WINDOW; index += 1) {
    const turn = turnAt(index)
    if (turn >= SHARP_TURN && turn > (best?.turn ?? 0)) {
      best = { index, turn }
    } else if (best && index - best.index >= WINDOW) {
      corners.push(best.index)
      best = null
    }
  }
  return best ? [...corners, best.index] : corners
}

const isStraight = (points: Point[], tolerance: number) => {
  const [from, to] = [points[0]!, points.at(-1)!]
  const length = distance(from, to)
  if (length === 0) return true
  const furthest = Math.max(
    ...points.map(
      ({ x, y }) =>
        Math.abs(
          (to.x - from.x) * (y - from.y) - (to.y - from.y) * (x - from.x)
        ) / length
    )
  )
  return furthest <= Math.max(tolerance, length * 0.035)
}

const toNode = ({ x, y }: Point, kind: StrokeNode['kind']): StrokeNode => ({
  kind,
  x: Math.round(x) + 0,
  y: Math.round(y) + 0,
})

const traceSection = (points: Point[], tolerance: number): StrokeNode[] => {
  if (points.length < 3 || isStraight(points, tolerance)) {
    return [toNode(points.at(-1)!, 'oncurve')]
  }
  const length = distance(points[0]!, points.at(-1)!)
  const curves = fitFreehand(points, Math.max(tolerance * 1.5, length * 0.02))
  return curves.flatMap((curve, index) => [
    ...curve.slice(1, -1).map((handle) => toNode(handle, 'offcurve')),
    {
      ...toNode(curve.at(-1)!, 'oncurve'),
      ...(index < curves.length - 1 && { smooth: true }),
    },
  ])
}

// Turns a line drawn by hand into one with few points. Tolerance is how far
// a hand may shake.
export const traceStroke = (
  drawn: Point[],
  tolerance: number
): StrokeNode[] | null => {
  if (drawn.length < 2) return null
  const points = placeEvenly(drawn, tolerance * 2)
  const stops = [0, ...findCorners(points), points.length - 1]
  let line = [
    toNode(points[0]!, 'oncurve'),
    ...stops
      .slice(1)
      .flatMap((stop, index) =>
        traceSection(points.slice(stops[index], stop + 1), tolerance)
      ),
  ]
  for (const index of listPointIndices(line).slice(1)) {
    const before = line[index - 1]!
    if (before.kind === 'oncurve') {
      line = moveLinePoint(line, index, straightenPoint(line[index]!, before))
    }
  }
  const isTooShort = line.every(
    (node) => distance(node, line[0]!) < tolerance * 2
  )
  return isTooShort ? null : line
}
