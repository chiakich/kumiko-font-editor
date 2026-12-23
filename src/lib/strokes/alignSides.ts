// Finds the places that belong together on the outlines of one stroke in
// several masters, so that all of them get the same points.

import { directionOf, distance, mix } from '@/lib/curves/bezier'
import type { Side, SidePoint } from '@/lib/strokes/sides'

const SAME_PLACE = 1e-4
// In segments of the centre line. A turn that is farther off is another one.
const MAX_SHIFT = 0.4

const mixPoints = (one: SidePoint, other: SidePoint, t: number): SidePoint => ({
  ...mix(one, other, t),
  u: one.u + (other.u - one.u) * t,
  direction:
    directionOf({ x: 0, y: 0 }, mix(one.direction, other.direction, t)) ??
    one.direction,
  heading: one.heading,
})

const insertAt = (points: SidePoint[], u: number): SidePoint => {
  const next = points.findIndex((point) => point.u >= u - SAME_PLACE)
  if (next < 0) return points.at(-1)!
  const after = points[next]!
  if (next === 0 || after.u - u < SAME_PLACE) return after
  const before = points[next - 1]!
  const point = mixPoints(before, after, (u - before.u) / (after.u - before.u))
  points.splice(next, 0, point)
  return point
}

const splitSide = (side: Side, breaks: number[]): Side[] | null => {
  const points = [...side.points]
  const places = breaks.map((u) => points.indexOf(insertAt(points, u)))
  const ends = [
    0,
    ...places.sort((one, other) => one - other),
    points.length - 1,
  ]
  const pieces = ends.slice(1).map((end, index) => ({
    isStraight: side.isStraight,
    points: points.slice(ends[index]!, end + 1),
  }))
  return pieces.every((piece) => piece.points.length > 1) ? pieces : null
}

// Where only a bold master has a loop to cut away, the others get a point too.
// Turns the pieces of each master into the masters of each piece.
export const alignPieces = (masters: Side[][]): Side[][] | null => {
  const most = masters.reduce((best, pieces) =>
    pieces.length > best.length ? pieces : best
  )
  const breaks = most
    .slice(1)
    .map(
      ({ points }, index) => (most[index]!.points.at(-1)!.u + points[0]!.u) / 2
    )
  const aligned = masters.map((pieces) =>
    pieces.length === most.length
      ? pieces
      : pieces.length === 1
        ? splitSide(pieces[0]!, breaks)
        : null
  )
  return aligned.every((pieces) => pieces !== null)
    ? most.map((_, index) => aligned.map((pieces) => pieces[index]!))
    : null
}

interface Knot {
  u: number
  kind: SidePoint['knot']
  points: Array<SidePoint | undefined>
}

// The points that any master needs, for all of them. May add to the points it
// is given.
export const alignKnots = (masters: SidePoint[][]): SidePoint[][] => {
  const knots: Knot[] = []
  masters.forEach((points, master) => {
    let from = 0
    for (const point of points.filter(({ knot }) => knot)) {
      const isOwn = ({ kind, u }: Knot, index: number) =>
        index >= from &&
        kind === point.knot &&
        Math.abs(u - point.u) < MAX_SHIFT
      let index = knots.findIndex(isOwn)
      if (index < 0) {
        const later = knots.findIndex(({ u }, at) => at >= from && u > point.u)
        index = later < 0 ? knots.length : later
        knots.splice(index, 0, { u: point.u, kind: point.knot, points: [] })
      }
      knots[index]!.points[master] = point
      from = index + 1
    }
  })
  return knots.map(({ u, points }) =>
    masters.map((all, master) => points[master] ?? insertAt(all, u))
  )
}

export const splitInMiddle = (points: SidePoint[]) => {
  const all =
    points.length > 5
      ? points
      : [points[0]!, mixPoints(points[0]!, points.at(-1)!, 0.5), points.at(-1)!]
  const middle = Math.floor(all.length / 2)
  return [all.slice(0, middle + 1), all.slice(middle)] as const
}

const MIN_KNOT_LENGTH = 8
// Less than this would leave no more than a dent.
const MIN_LENGTH = 2

// Leaves out points that are too close to others to be of use.
export const cutAtKnots = (masters: SidePoint[][]): SidePoint[][][] => {
  const points = masters.map((all) => [...all])
  const isApart = (from: SidePoint[], to: SidePoint[]) => {
    const lengths = from.map((point, master) => distance(point, to[master]!))
    return (
      Math.max(...lengths) >= MIN_KNOT_LENGTH &&
      Math.min(...lengths) >= MIN_LENGTH
    )
  }
  const knots = alignKnots(points)
  const ends = points.map((all) => all.at(-1)!)
  const spans: SidePoint[][][] = []
  let from = points.map((all) => all[0]!)
  const cut = (to: SidePoint[]) => {
    spans.push(
      points.map((all, master) =>
        all.slice(all.indexOf(from[master]!), all.lastIndexOf(to[master]!) + 1)
      )
    )
    from = to
  }
  for (const knot of knots) {
    const isAfter = points.every(
      (all, master) => all.indexOf(knot[master]!) > all.indexOf(from[master]!)
    )
    if (isAfter && isApart(from, knot) && isApart(knot, ends)) cut(knot)
  }
  cut(ends)
  return spans
}
