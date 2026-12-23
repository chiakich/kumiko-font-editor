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
// Whole units move the handles this far when nothing is left to balance.
const SETTLED = 2
const MIN_GAIN = 0.8
const MAX_ROUNDS = 10

// How far each handle goes on the way to the place where the two meet. Null for
// a curve whose handles do not point to one place.
const readShares = (curve: Curve) => {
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
  return { out, into, toCorner, fromCorner, a, b }
}

export const balanceCurve = (curve: Curve, original = curve): Curve | null => {
  const shares = readShares(curve)
  if (!shares) return null
  const { out, into, toCorner, fromCorner, a, b } = shares
  const start = curve[0]!
  const end = curve[3]!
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
  // Whole units turn a short handle, which moves the place where the two meet.
  // Without this the curve would change a little every time.
  const after = readShares(balanced)
  if (!after || Math.abs(after.a - after.b) > Math.abs(a - b) * MIN_GAIN) {
    return null
  }
  const change = deviationBetween(
    tracePoints(original, TRACE_STEPS),
    tracePoints(balanced, TRACE_STEPS)
  )
  return change <= Math.max(1, distance(start, end) * MAX_CHANGE)
    ? balanced
    : null
}

// Balances until another run would find nothing to do.
const settleCurve = (original: Curve) => {
  let settled: Curve | null = null
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const curve: Curve = settled ?? original
    const next = balanceCurve(curve, original)
    if (!next || next.every((at, i) => distance(at, curve[i]!) <= SETTLED)) {
      break
    }
    settled = next
  }
  return settled
}

export const balanceContour = (
  contour: Contour,
  isIncluded: (segment: number) => boolean
) => {
  let count = 0
  const segments = contour.segments.map((segment, index) => {
    if (segment.kind !== 'cubic' || !isIncluded(index)) return segment
    const curve = settleCurve(listCurves(contour, index)[0]!)
    if (!curve) return segment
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
