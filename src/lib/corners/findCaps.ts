import { distance, dot, pointAt, type Point } from '@/lib/curves/bezier'
import type { Contour } from '@/lib/curves/contour'
import {
  bendAt,
  curveOf,
  FLATTER,
  nextSegment,
  previousSegment,
  RADIANS,
  type Outline,
  type Rounding,
} from '@/lib/corners/outline'

const LEAST_TURN = 150 * RADIANS
const MOST_TURN = 215 * RADIANS
// A sharp corner that was rounded turns as much, but in one piece.
const LEAST_TURN_OF_ONE = 165 * RADIANS
const LONGEST = 8
const STEPS = 12
const MOST_SKEW = 0.6
const DEPTH = { least: 0.3, most: 0.95 }
// A brush point is a triangle, which has half of its box.
const LEAST_FILL = 0.65

export const readFarthest = (
  contour: Contour,
  segments: number[],
  axis: Point
): Point =>
  segments
    .flatMap((segment) => {
      const curve = curveOf(contour, segment)
      return Array.from({ length: STEPS + 1 }, (_, step) =>
        pointAt(curve, step / STEPS)
      )
    })
    .reduce((far, point) => (dot(point, axis) > dot(far, axis) ? point : far))

// Outwards along the stroke.
export const readAxis = (into: Point, out: Point): Point | null => {
  const axis = { x: into.x - out.x, y: into.y - out.y }
  const length = Math.hypot(axis.x, axis.y)
  return length > 0.5 ? { x: axis.x / length, y: axis.y / length } : null
}

const readWidth = (contour: Contour, segments: number[], axis: Point) => {
  const across = { x: -axis.y, y: axis.x }
  const points = segments.flatMap((segment) => {
    const curve = curveOf(contour, segment)
    return Array.from({ length: STEPS + 1 }, (_, step) =>
      pointAt(curve, step / STEPS)
    )
  })
  const [start, end] = [points[0]!, points.at(-1)!]
  const span = { x: end.x - start.x, y: end.y - start.y }
  const width = Math.abs(dot(span, across))
  const middle = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }
  const depth =
    dot(readFarthest(contour, segments, axis), axis) - dot(middle, axis)
  const area = Math.abs(
    points.reduce((sum, { x, y }, index) => {
      const next = points[(index + 1) % points.length]!
      return sum + x * next.y - next.x * y
    }, 0) / 2
  )
  const isRound =
    Math.abs(dot(span, axis)) <= width * MOST_SKEW &&
    depth >= width * DEPTH.least &&
    depth <= width * DEPTH.most &&
    area >= width * depth * LEAST_FILL
  return isRound ? width : null
}

// Round ends of strokes, of whatever curves they are made.
export const findCaps = (
  { contour, tangents }: Outline,
  turns: number[],
  maxRadius: number
): Rounding[] => {
  // The largest radius beside which the neighbour is still flat.
  const readFlatness = (
    knot: number,
    segment: number | null,
    isEnd: boolean
  ) =>
    segment !== null && tangents[knot]?.isSmooth
      ? FLATTER / bendAt(contour, segment, isEnd)
      : 0
  const found: Array<{ cap: Rounding; off: number; segments: number[] }> = []
  turns.forEach((firstTurn, first) => {
    const flatBefore = readFlatness(
      first,
      previousSegment(contour, first),
      true
    )
    if (firstTurn === 0 || flatBefore === 0) return
    const segments: number[] = []
    let total = 0
    for (let segment = first; segments.length < LONGEST; ) {
      const turn = turns[segment]!
      total += turn
      if (turn * firstTurn <= 0 || Math.abs(total) > MOST_TURN) return
      segments.push(segment)
      const end = (segment + 1) % contour.knots.length
      const next = nextSegment(contour, end)
      const flatAfter = readFlatness(end, next, false)
      const least = segments.length === 1 ? LEAST_TURN_OF_ONE : LEAST_TURN
      const axis =
        Math.abs(total) >= least && flatAfter > 0
          ? readAxis(tangents[first]!.into, tangents[end]!.out)
          : null
      const width = axis && readWidth(contour, segments, axis)
      const radius = (width ?? 0) / 2
      if (
        radius > 0 &&
        radius <= maxRadius &&
        radius <= Math.min(flatBefore, flatAfter)
      ) {
        found.push({
          cap: {
            first,
            count: segments.length,
            corners: 2,
            radius,
            turn: total,
            isHalfCircle: true,
          },
          off: Math.abs(Math.abs(total) - Math.PI),
          segments: [...segments],
        })
      }
      if (next === null || next === first || !tangents[next]?.isSmooth) return
      segment = next
    }
  })
  const taken = new Set<number>()
  return found
    .sort((one, other) => one.off - other.off)
    .flatMap(({ cap, segments }) => {
      if (segments.some((segment) => taken.has(segment))) return []
      segments.forEach((segment) => taken.add(segment))
      return cap
    })
}

// Of the arc in this contour; other masters have it wider or narrower.
export const readOwnRadius = (
  contour: Contour,
  { first, count, turn }: Rounding
) =>
  distance(
    contour.knots[first]!,
    contour.knots[(first + count) % contour.knots.length]!
  ) /
  2 /
  Math.sin(Math.min(Math.abs(turn), Math.PI) / 2)
