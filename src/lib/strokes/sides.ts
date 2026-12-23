// What the two sides of a stroke are made of, and the geometry they share.

import { cross, dot, mix, type Point } from '@/lib/curves/bezier'

export interface SidePoint extends Point {
  direction: Point
  // The way the centre line runs beside it.
  heading: Point
  // How far along the centre line, in segments.
  u: number
  // Why the outline needs a point here: it turns back on this axis, or goes on
  // after it was straight, or the reverse.
  knot?: 'x' | 'y' | 'joint'
}

export interface Side {
  points: SidePoint[]
  isStraight: boolean
}

// What lies between two corners of the centre line.
export interface Section {
  right: Side[]
  left: Side[]
  start: SidePoint
  end: SidePoint
  // Half the thickness there.
  startHalf: number
  endHalf: number
}

export const reverse = ({ x, y }: Point): Point => ({ x: -x, y: -y })
export const leftOf = ({ x, y }: Point): Point => ({ x: -y, y: x })
export const along = (point: Point, direction: Point, length: number) => ({
  x: point.x + direction.x * length,
  y: point.y + direction.y * length,
})

export const intersectLines = (
  a: Point,
  aDirection: Point,
  b: Point,
  bDirection: Point
) => {
  const turn = cross(aDirection, bDirection)
  if (Math.abs(turn) < 1e-6) return null
  const gap = { x: b.x - a.x, y: b.y - a.y }
  const first = cross(gap, bDirection) / turn
  return {
    point: along(a, aDirection, first),
    first,
    second: cross(gap, aDirection) / turn,
  }
}

export const crossPieces = (a: Point, b: Point, c: Point, d: Point) => {
  const one = { x: b.x - a.x, y: b.y - a.y }
  const other = { x: d.x - c.x, y: d.y - c.y }
  const turn = cross(one, other)
  if (Math.abs(turn) < 1e-9) return null
  const gap = { x: c.x - a.x, y: c.y - a.y }
  const first = cross(gap, other) / turn
  const second = cross(gap, one) / turn
  const isWithin = (share: number) => share > -1e-6 && share < 1 + 1e-6
  return isWithin(first) && isWithin(second)
    ? { ...mix(a, b, first), first, second }
    : null
}

export const ARC_STEPS = 12

// From a side of the stroke to the tip of its round end.
export const listArc = (from: Point, tip: Point, forward: Point): Point[] => {
  const gap = { x: tip.x - from.x, y: tip.y - from.y }
  const rise = dot(gap, forward)
  const start = along(tip, forward, -rise)
  const across = { x: start.x - from.x, y: start.y - from.y }
  return Array.from({ length: ARC_STEPS + 1 }, (_, step) => {
    const angle = (step / ARC_STEPS) * (Math.PI / 2)
    const point = along(from, across, 1 - Math.cos(angle))
    return along(point, forward, rise * Math.sin(angle))
  })
}

// The first place along the line.
export const findCrossing = (line: Point[], other: Point[]) => {
  for (let index = 0; index < line.length - 1; index += 1) {
    const found = other
      .slice(1)
      .flatMap((to, at) => {
        const place = crossPieces(
          line[index]!,
          line[index + 1]!,
          other[at]!,
          to
        )
        return place ? [{ index, at, ...place }] : []
      })
      .sort((one, two) => one.first - two.first)[0]
    if (found) return found
  }
  return null
}
