import type { PathNode } from '@/domain'
import {
  cross,
  directionOf,
  distance,
  pointAt,
  roundPoint,
  subtract,
  type Curve,
  type Point,
} from '@/lib/curves/bezier'
import { listCurves, readContour } from '@/lib/curves/contour'
import type { Side } from '@/lib/strokes/sides'
import {
  KAPPA,
  outlineCurves,
  outlineSides,
  type OutlineOptions,
} from '@/lib/strokes/strokeOutline'
import type { Ink, InkPlace } from '@/lib/writing/ink'
import { traceInk } from '@/lib/writing/inkEdge'

type Options = OutlineOptions & { isClockwise?: boolean; unitsPerEm?: number }

const listCircle = ({ x, y, ...place }: InkPlace): Curve[] => {
  const radius = Math.max(1, place.radius)
  const bend = radius * KAPPA
  const at = (dx: number, dy: number) => ({ x: x + dx, y: y + dy })
  return [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ].map(([ux, uy]) => {
    const [ox, oy] = [ux! * radius, uy! * radius]
    const [bx, by] = [ux! * bend, uy! * bend]
    return [at(ox, oy), at(ox - by, oy + bx), at(bx - oy, by + ox), at(-oy, ox)]
  })
}

const FLAT = 0.7

const simplify = (points: Point[]): Point[] => {
  const [start, end] = [points[0]!, points.at(-1)!]
  const along = directionOf(start, end)
  let far = 0
  let most = FLAT
  points.forEach((point, index) => {
    const off = along
      ? Math.abs(cross(along, subtract(point, start)))
      : distance(point, start)
    if (off > most) [far, most] = [index, off]
  })
  return far === 0
    ? [start, end]
    : [
        ...simplify(points.slice(0, far + 1)).slice(0, -1),
        ...simplify(points.slice(far)),
      ]
}

const listEdges = (sides: Side[]): Curve[] => {
  const corners = sides.flatMap(({ points }) => simplify(points).slice(0, -1))
  return corners.map((point, index) => [
    point,
    corners[(index + 1) % corners.length]!,
  ])
}

const MIN_STEPS = 8
const STEP_LENGTH = 10
// In a font of 1000 units, or fewer.
const MAX_AWAY = 4

// So close that a long curve is not taken for its chords.
const listPoints = (curve: Curve) => {
  const length = curve
    .slice(1)
    .reduce((sum, point, index) => sum + distance(curve[index]!, point), 0)
  const steps =
    curve.length === 2
      ? 1
      : Math.max(MIN_STEPS, Math.ceil(length / STEP_LENGTH))
  return Array.from({ length: steps + 1 }, (_, step) =>
    pointAt(curve, step / steps)
  )
}

const isNear = (point: Point, line: Point[], reach: number) =>
  line.slice(1).some((to, index) => {
    const from = line[index]!
    const way = subtract(to, from)
    const size = way.x * way.x + way.y * way.y
    const off = subtract(point, from)
    const t = size > 0 ? (off.x * way.x + off.y * way.y) / size : 0
    const share = Math.min(1, Math.max(0, t))
    return Math.hypot(off.x - way.x * share, off.y - way.y * share) <= reach
  })

const areaOf = (points: Point[]) =>
  points.reduce(
    (sum, point, index) =>
      sum + cross(point, points[(index + 1) % points.length]!) / 2,
    0
  )

export const isFaithful = (
  sides: Side[],
  nodes: PathNode[],
  { isClockwise = false, unitsPerEm = 1000 }: Omit<Options, 'kind'> = {}
) => {
  const contour = readContour({ id: 'ink', closed: true, nodes })
  if (!contour) return false
  const line = contour.segments.flatMap((_, index) =>
    listCurves(contour, index).flatMap(listPoints)
  )
  const reach = MAX_AWAY * Math.max(1, unitsPerEm / 1000)
  const ring = sides.flatMap(({ points }) => points)
  // Where the ink is thin, its two sides can get past each other.
  const share = (areaOf(line) / areaOf(ring)) * (isClockwise ? -1 : 1)
  return share > 0.5 && ring.every((point) => isNear(point, line, reach))
}

const outlineRing = (sides: Side[], options: Options) => {
  const nodes = outlineSides(sides, options)
  if (nodes && isFaithful(sides, nodes, options)) return nodes
  // Better too many points than a stroke that is gone.
  const edges = listEdges(sides)
  const corners = edges.map(([corner]) => roundPoint(corner!))
  return Math.abs(areaOf(corners)) >= 1 ? outlineCurves(edges, options) : null
}

// The contours of a written stroke: one, and another for each hole in a loop.
export const outlineInk = (ink: Ink, options: Options): PathNode[][] => {
  const { places } = ink
  const [outer, ...holes] =
    places.length > 1
      ? traceInk(ink).map((sides) => outlineRing(sides, options))
      : []
  if (outer) return [outer, ...holes.filter((hole) => hole !== null)]
  const widest = places.reduce((most, place) =>
    place.radius > most.radius ? place : most
  )
  return [outlineCurves(listCircle(widest), options)]
}
