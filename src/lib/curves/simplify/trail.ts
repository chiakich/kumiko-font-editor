import {
  cross,
  directionOf,
  distance,
  endDirection,
  pointAt,
  splitAt,
  startDirection,
  type Curve,
  type Point,
} from '@/lib/curves/bezier'
import { listCurves, type Contour } from '@/lib/curves/contour'

// One curve of the outline, from a place to the next one.
export interface Step {
  curve: Curve
  segment: number
  isLine: boolean
  length: number
  // Points between its ends.
  inner: Point[]
}

// A contour as a row of places, which are its points and those that TrueType
// curves leave out. Step n runs from place n to the next one.
export interface Trail {
  contour: Contour
  closed: boolean
  places: Point[]
  // The knot at each place, where there is one.
  knots: Array<number | null>
  steps: Step[]
}

const LINE_SPACING = 16
const MAX_LINE_SAMPLES = 7
const CURVE_SPACING = 9
const MAX_CURVE_SAMPLES = 9
const LEAST_ROUND = 8
// Sine of the angle.
const ROUND_TURN = 0.45

export const wrap = (index: number, count: number) =>
  ((index % count) + count) % count

const makeStep = (curve: Curve, segment: number): Step => {
  const isLine = curve.length === 2
  const chain = curve
    .slice(1)
    .reduce((sum, point, index) => sum + distance(curve[index]!, point), 0)
  const length = isLine
    ? chain
    : (chain + distance(curve[0]!, curve.at(-1)!)) / 2
  const count = isLine
    ? Math.min(MAX_LINE_SAMPLES, Math.floor(length / LINE_SPACING))
    : Math.min(
        MAX_CURVE_SAMPLES,
        Math.max(1, Math.floor(length / CURVE_SPACING))
      )
  return {
    curve,
    segment,
    isLine,
    length,
    inner: Array.from({ length: count }, (_, index) =>
      pointAt(curve, (index + 1) / (count + 1))
    ),
  }
}

// Lines on top of a round shape, or at its side, which turns back in the middle
// of them.
export const listTurningLines = ({ knots, segments, path }: Contour) => {
  const count = segments.length
  if (!path.closed || count < LEAST_ROUND) return []
  const wayOf = (index: number) => {
    const at = wrap(index, count)
    return segments[at]!.kind === 'line'
      ? directionOf(knots[at]!, knots[wrap(at + 1, count)]!)
      : null
  }
  return segments.flatMap((_, index) => {
    const [before, way, after] = [
      wayOf(index - 1),
      wayOf(index),
      wayOf(index + 1),
    ]
    if (!before || !way || !after || Math.abs(way.x * way.y) > 1e-9) return []
    const [into, out] = [cross(before, way), cross(way, after)]
    return into * out > 0 &&
      Math.max(Math.abs(into), Math.abs(out)) < ROUND_TURN
      ? [index]
      : []
  })
}

export const readTrail = (
  contour: Contour,
  halved: ReadonlySet<number> = new Set()
): Trail => {
  const places: Point[] = []
  const knots: Array<number | null> = []
  const steps: Step[] = []
  contour.segments.forEach((_, segment) => {
    const curves = listCurves(contour, segment)
    const pieces = halved.has(segment) ? splitAt(curves[0]!, 0.5) : curves
    pieces.forEach((curve, index) => {
      places.push(curve[0]!)
      knots.push(index === 0 ? segment : null)
      steps.push(makeStep(curve, segment))
    })
  })
  const { closed } = contour.path
  if (!closed) {
    places.push(contour.knots.at(-1)!)
    knots.push(contour.knots.length - 1)
  }
  return { contour, closed, places, knots, steps }
}

export interface Way {
  direction: Point
  // The longer, the less rounding can turn it.
  reach: number
}

const toWay = (curve: Curve, isEnd: boolean): Way | null => {
  const from = isEnd ? curve.at(-1)! : curve[0]!
  const direction = isEnd ? endDirection(curve) : startDirection(curve)
  if (!direction) return null
  const next = (isEnd ? [...curve].reverse() : curve)
    .slice(1)
    .find((point) => distance(from, point) > 1e-9)!
  return {
    direction: isEnd ? { x: -direction.x, y: -direction.y } : direction,
    reach: distance(from, next),
  }
}

// Both in the direction of travel.
export const wayInto = ({ curve }: Step) => toWay(curve, true)
export const wayOut = ({ curve }: Step) => toWay(curve, false)

export const middleWay = (
  before: Point,
  point: Point,
  after: Point
): Point | null => {
  const into = directionOf(before, point)
  const out = directionOf(point, after)
  if (!into || !out) return into ?? out
  // Exact for a circle.
  const [first, second] = [distance(before, point), distance(point, after)]
  const way = {
    x: into.x * second + out.x * first,
    y: into.y * second + out.y * first,
  }
  return directionOf({ x: 0, y: 0 }, way)
}
