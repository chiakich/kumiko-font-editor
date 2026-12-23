import { cross, subtract, tracePoints, type Point } from '@/lib/curves/bezier'
import { listCurves, nextKnot, type Contour } from '@/lib/curves/contour'

const STEPS = 6

interface Trace {
  points: Point[]
  xMin: number
  xMax: number
  yMin: number
  yMax: number
}

const traceSegment = (contour: Contour, segment: number): Trace => {
  const points = listCurves(contour, segment).flatMap((curve, index) =>
    curve.length === 2
      ? curve.slice(index > 0 ? 1 : 0)
      : tracePoints(curve, STEPS).slice(index > 0 ? 1 : 0)
  )
  const xs = points.map(({ x }) => x)
  const ys = points.map(({ y }) => y)
  return {
    points,
    xMin: Math.min(...xs),
    xMax: Math.max(...xs),
    yMin: Math.min(...ys),
    yMax: Math.max(...ys),
  }
}

const sideOf = (from: Point, to: Point, point: Point) =>
  Math.sign(cross(subtract(to, from), subtract(point, from)))

const isCrossed = (one: Trace, other: Trace) => {
  if (
    one.xMax < other.xMin ||
    other.xMax < one.xMin ||
    one.yMax < other.yMin ||
    other.yMax < one.yMin
  ) {
    return false
  }
  return one.points.slice(1).some((b, i) => {
    const a = one.points[i]!
    return other.points.slice(1).some((d, j) => {
      const c = other.points[j]!
      return (
        sideOf(a, b, c) * sideOf(a, b, d) < 0 &&
        sideOf(c, d, a) * sideOf(c, d, b) < 0
      )
    })
  })
}

// Pairs of segments of one contour that cut through each other.
export const listCrossings = (contour: Contour): Array<[number, number]> => {
  const traces = contour.segments.map((_, segment) =>
    traceSegment(contour, segment)
  )
  return traces.flatMap((one, index) =>
    traces
      .slice(index + 1)
      .flatMap(
        (other, step): Array<[number, number]> =>
          isCrossed(one, other) ? [[index, index + 1 + step]] : []
      )
  )
}

// Points of the segments that cross in the new contour but not in the old one.
export const listCrossedKnots = (before: Contour, after: Contour) => {
  const crossings = listCrossings(after)
  if (
    crossings.length === 0 ||
    crossings.length <= listCrossings(before).length
  ) {
    return new Set<string>()
  }
  return new Set(
    crossings
      .flat()
      .flatMap((segment) => [
        after.knots[segment]!.id,
        nextKnot(after, segment).id,
      ])
  )
}
