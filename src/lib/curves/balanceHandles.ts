import {
  cross,
  directionOf,
  distance,
  subtract,
  type Curve,
  type Point,
} from '@/lib/curves/bezier'
import { listCurves, moveHandle, type Contour } from '@/lib/curves/contour'

const MIN_TURN = 0.02

const placeHandle = (from: Point, corner: Point, share: number): Point => ({
  x:
    from.x === corner.x
      ? from.x
      : Math.round(from.x + (corner.x - from.x) * share),
  y:
    from.y === corner.y
      ? from.y
      : Math.round(from.y + (corner.y - from.y) * share),
})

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
  // Equal shares that leave the area under the curve as it was.
  const area = 2 * (a + b) - a * b
  const share = area > 0 && area < 4 ? 2 - Math.sqrt(4 - area) : (a + b) / 2
  const at = (from: Point, direction: Point, length: number) => ({
    x: Math.abs(direction.x) < 1e-9 ? from.x : from.x + direction.x * length,
    y: Math.abs(direction.y) < 1e-9 ? from.y : from.y + direction.y * length,
  })
  return [
    start,
    placeHandle(start, at(start, out, toCorner), share),
    placeHandle(end, at(end, into, fromCorner), share),
    end,
  ]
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
      isChanged: true,
    }
  })
  return { contour: { ...contour, segments }, count }
}
