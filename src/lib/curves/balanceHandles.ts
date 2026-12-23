import {
  cross,
  deviationBetween,
  directionOf,
  distance,
  roundHandle,
  subtract,
  tracePoints,
  type Curve,
  type Point,
} from '@/lib/curves/bezier'
import { listCurves, moveHandle, type Contour } from '@/lib/curves/contour'

const MIN_TURN = 0.02

// Past the place where the handles meet, a curve has a loop or a hook.
const MAX_SHARE = 1.25
const MAX_CHANGE = 0.05
const TRACE_STEPS = 16

// Null for a curve whose handles do not point to one place.
export const balanceCurve = (curve: Curve): Curve | null => {
  const [start, first, second, end] = curve as [Point, Point, Point, Point]
  const out = directionOf(start, first)
  const into = directionOf(end, second)
  if (!out || !into) return null
  const turn = cross(out, into)
  if (Math.abs(turn) < MIN_TURN) return null
  const gap = subtract(end, start)
  const toCorner = cross(gap, into) / turn
  const fromCorner = cross(gap, out) / turn
  if (toCorner <= 0 || fromCorner <= 0) return null
  const a = distance(start, first) / toCorner
  const b = distance(end, second) / fromCorner
  if (a > MAX_SHARE || b > MAX_SHARE) return null
  // Equal shares that leave the area under the curve as it was.
  const share = 2 - Math.sqrt(4 - 2 * (a + b) + a * b)
  if (share > 1) return null
  const place = (point: Point, direction: Point, length: number) =>
    roundHandle(
      {
        x: point.x + direction.x * length,
        y: point.y + direction.y * length,
      },
      [{ point, direction }]
    )
  const balanced = [
    start,
    place(start, out, toCorner * share),
    place(end, into, fromCorner * share),
    end,
  ]
  const change = deviationBetween(
    tracePoints(curve, TRACE_STEPS),
    tracePoints(balanced, TRACE_STEPS)
  )
  return change <= Math.max(1, distance(start, end) * MAX_CHANGE)
    ? balanced
    : null
}

export const balanceContour = (
  contour: Contour,
  isIncluded: (segment: number) => boolean
) => {
  let count = 0
  const segments = contour.segments.map((segment, index) => {
    if (segment.kind !== 'cubic' || !isIncluded(index)) return segment
    const curve = balanceCurve(listCurves(contour, index)[0]!)
    if (
      !curve ||
      segment.handles.every(
        (handle, at) => distance(handle, curve[at + 1]!) <= 1
      )
    ) {
      return segment
    }
    count += 1
    return {
      ...segment,
      handles: segment.handles.map((handle, at) =>
        moveHandle(handle, curve[at + 1]!)
      ),
    }
  })
  return { contour: { ...contour, segments }, count }
}
