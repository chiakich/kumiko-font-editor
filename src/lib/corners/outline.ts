import { generateId } from '@/domain/glyphGeometry'
import {
  cross,
  directionOf,
  distance,
  dot,
  endDirection,
  startDirection,
  subtract,
  type Curve,
  type Point,
} from '@/lib/curves/bezier'
import {
  listCurves,
  nextKnot,
  type Contour,
  type Segment,
} from '@/lib/curves/contour'

export const RADIANS = Math.PI / 180

export const move = (from: Point, direction: Point, length: number): Point => ({
  x: from.x + direction.x * length,
  y: from.y + direction.y * length,
})
export const reverse = ({ x, y }: Point): Point => ({ x: -x, y: -y })
export const rotate = ({ x, y }: Point, angle: number): Point => ({
  x: x * Math.cos(angle) - y * Math.sin(angle),
  y: x * Math.sin(angle) + y * Math.cos(angle),
})
// To the left of the direction for a positive side, else to the right.
export const normalOf = ({ x, y }: Point, side: number): Point => ({
  x: -y * side,
  y: x * side,
})

// In radians, positive when it goes to the left.
export const signedTurn = (from: Point, to: Point) =>
  Math.atan2(cross(from, to), dot(from, to))

// How far along each of two lines they meet; the second is walked backwards.
export const meetLines = (
  start: Point,
  into: Point,
  end: Point,
  out: Point
): { ahead: number; back: number } | null => {
  const size = cross(into, out)
  if (Math.abs(size) < 1e-6) return null
  const span = subtract(end, start)
  return { ahead: cross(span, out) / size, back: cross(into, span) / size }
}

export const previousSegment = ({ path, segments }: Contour, knot: number) =>
  knot > 0 ? knot - 1 : path.closed ? segments.length - 1 : null

export const nextSegment = ({ segments }: Contour, knot: number) =>
  knot < segments.length ? knot : null

export const isCurved = ({ kind }: Segment) =>
  kind === 'cubic' || kind === 'quadratic'

export const curveOf = (contour: Contour, segment: number): Curve => [
  contour.knots[segment]!,
  ...contour.segments[segment]!.handles,
  nextKnot(contour, segment),
]

export const lengthOf = (contour: Contour, segment: number) =>
  distance(contour.knots[segment]!, nextKnot(contour, segment))

// A curve next to a corner is much flatter than the corner.
export const FLATTER = 0.5

// How far a segment bends where it touches a knot, as one over the radius.
export const bendAt = (contour: Contour, segment: number, isEnd: boolean) => {
  if (!isCurved(contour.segments[segment]!)) return 0
  const curve = curveOf(contour, segment)
  const [a, b, c] = isEnd ? curve.toReversed() : curve
  const first = { x: b!.x - a!.x, y: b!.y - a!.y }
  const second = { x: c!.x - b!.x, y: c!.y - b!.y }
  const length = Math.hypot(first.x, first.y)
  if (length === 0) return Infinity
  const degree = curve.length - 1
  return (
    (((degree - 1) / degree) *
      Math.abs(first.x * second.y - first.y * second.x)) /
    length ** 3
  )
}

interface Side {
  direction: Point
  // Rounding the points turns a short piece more than a long one.
  length: number
}

export interface Tangents {
  into: Point
  out: Point
  isSmooth: boolean
}

const readSide = (contour: Contour, segment: number, isEnd: boolean) => {
  const curve = curveOf(contour, segment)
  const direction = isEnd ? endDirection(curve) : startDirection(curve)
  if (!direction) return null
  const [from, to] = isEnd ? [curve.at(-1)!, curve.at(-2)!] : curve
  return {
    direction: isEnd ? reverse(direction) : direction,
    length: distance(from!, to!) || distance(curve[0]!, curve.at(-1)!),
  }
}

const allowedTurn = ({ length }: Side, other: Side) =>
  Math.min(25, 4 + (0.8 / RADIANS) * (1 / length + 1 / other.length)) * RADIANS

export const readTangents = (
  contour: Contour,
  knot: number
): Tangents | null => {
  const before = previousSegment(contour, knot)
  const after = nextSegment(contour, knot)
  const into = before === null ? null : readSide(contour, before, true)
  const out = after === null ? null : readSide(contour, after, false)
  if (!into || !out) return null
  if (
    Math.abs(signedTurn(into.direction, out.direction)) > allowedTurn(into, out)
  ) {
    return { into: into.direction, out: out.direction, isSmooth: false }
  }
  // The longer way tells the direction best.
  const isLine = (segment: number) => contour.segments[segment]!.kind === 'line'
  const shared =
    isLine(before!) === isLine(after!)
      ? directionOf(
          move(contour.knots[knot]!, into.direction, -into.length),
          move(contour.knots[knot]!, out.direction, out.length)
        )!
      : into.length >= out.length
        ? into.direction
        : out.direction
  return { into: shared, out: shared, isSmooth: true }
}

// Points that a TrueType curve has only by implication become real ones here,
// so that every curve has one handle.
export const expandQuadratics = (contour: Contour) => {
  const impliedIds = new Set<string>()
  const knots: Contour['knots'] = []
  const segments: Segment[] = []
  contour.segments.forEach((segment, index) => {
    knots.push(contour.knots[index]!)
    if (segment.kind !== 'quadratic' || segment.handles.length < 2) {
      segments.push(segment)
      return
    }
    listCurves(contour, index).forEach((curve, piece, curves) => {
      segments.push({ ...segment, handles: [segment.handles[piece]!] })
      if (piece === curves.length - 1) return
      const { x, y } = curve.at(-1)!
      const id = generateId('node')
      impliedIds.add(id)
      knots.push({
        id,
        kind: 'oncurve',
        x,
        y,
        segmentType: 'quadratic',
        smooth: true,
      })
    })
  })
  if (!contour.path.closed) knots.push(contour.knots.at(-1)!)
  return { contour: { path: contour.path, knots, segments }, impliedIds }
}

export const collapseQuadratics = (
  contour: Contour,
  impliedIds: Set<string>
): Contour => {
  const knots: Contour['knots'] = []
  const segments: Segment[] = []
  contour.knots.forEach((knot, index) => {
    const segment = contour.segments[index]
    const before = segments.at(-1)
    if (
      impliedIds.has(knot.id) &&
      before &&
      segment &&
      !before.isChanged &&
      !segment.isChanged
    ) {
      segments[segments.length - 1] = {
        ...before,
        handles: [...before.handles, ...segment.handles],
      }
      return
    }
    knots.push(knot)
    if (segment) segments.push(segment)
  })
  return { path: contour.path, knots, segments }
}

export interface Outline {
  contour: Contour
  tangents: Array<Tangents | null>
}

// A run of curves that lies on one circle and stands in for a corner, or for
// both corners of a stroke end where no point tells them apart.
export interface Rounding {
  first: number
  count: number
  corners: 1 | 2
  radius: number
  turn: number
  // Both corners of a stroke end are gone: it is a half circle.
  isHalfCircle: boolean
}
