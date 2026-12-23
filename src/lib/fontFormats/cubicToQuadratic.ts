export interface Point {
  x: number
  y: number
}

export type Cubic = [Point, Point, Point, Point]

const MAX_CURVES = 100

const mix = (from: Point, to: Point, t: number): Point => ({
  x: from.x + (to.x - from.x) * t,
  y: from.y + (to.y - from.y) * t,
})
const subtract = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y })
const isWithin = ({ x, y }: Point, distance: number) =>
  Math.hypot(x, y) <= distance

const getPart = ([p0, p1, p2, p3]: Cubic, from: number, to: number): Cubic => {
  const at = (a: number, b: number, c: number) => {
    const q0 = mix(p0, p1, a)
    const q1 = mix(p1, p2, a)
    const q2 = mix(p2, p3, a)
    return mix(mix(q0, q1, b), mix(q1, q2, b), c)
  }
  return [
    at(from, from, from),
    at(from, from, to),
    at(from, to, to),
    at(to, to, to),
  ]
}

const intersectHandles = ([p0, p1, p2, p3]: Cubic): Point | null => {
  const start = subtract(p1, p0)
  const end = subtract(p3, p2)
  const cross = start.x * end.y - start.y * end.x
  if (Math.abs(cross) < 1e-9) return null
  const gap = subtract(p2, p0)
  return mix(p0, p1, (gap.x * end.y - gap.y * end.x) / cross)
}

// Takes the control points of the difference between two curves.
const staysWithin = ([p0, p1, p2, p3]: Cubic, distance: number): boolean => {
  if (isWithin(p1, distance) && isWithin(p2, distance)) return true
  const middle = {
    x: (p0.x + 3 * (p1.x + p2.x) + p3.x) / 8,
    y: (p0.y + 3 * (p1.y + p2.y) + p3.y) / 8,
  }
  if (!isWithin(middle, distance)) return false
  const slope = {
    x: (p3.x + p2.x - p1.x - p0.x) / 8,
    y: (p3.y + p2.y - p1.y - p0.y) / 8,
  }
  return (
    staysWithin(
      [p0, mix(p0, p1, 0.5), subtract(middle, slope), middle],
      distance
    ) &&
    staysWithin(
      [
        middle,
        { x: middle.x + slope.x, y: middle.y + slope.y },
        mix(p2, p3, 0.5),
        p3,
      ],
      distance
    )
  )
}

const isClose = (
  [start, control, end]: [Point, Point, Point],
  [p0, p1, p2, p3]: Cubic,
  distance: number
) =>
  isWithin(subtract(end, p3), distance) &&
  staysWithin(
    [
      subtract(start, p0),
      subtract(mix(start, control, 2 / 3), p1),
      subtract(mix(end, control, 2 / 3), p2),
      subtract(end, p3),
    ],
    distance
  )

const fitCurves = (cubic: Cubic, count: number, distance: number) => {
  const parts = Array.from({ length: count }, (_, index) =>
    getPart(cubic, index / count, (index + 1) / count)
  )
  const controls = parts.map(([p0, p1, p2, p3], index) =>
    mix(mix(p0, p1, 1.5), mix(p3, p2, 1.5), index / (count - 1))
  )
  let start = cubic[0]
  for (const [index, part] of parts.entries()) {
    const end =
      index === count - 1
        ? cubic[3]
        : mix(controls[index], controls[index + 1], 0.5)
    if (!isClose([start, controls[index], end], part, distance)) return null
    start = end
  }
  return controls
}

// The method of cu2qu. The curves meet halfway between their controls, where
// TrueType needs no point.
export const getQuadraticControls = (
  cubic: Cubic,
  distance: number
): Point[] => {
  const control = intersectHandles(cubic)
  if (control && isClose([cubic[0], control, cubic[3]], cubic, distance)) {
    return [control]
  }
  for (let count = 2; count < MAX_CURVES; count += 1) {
    const controls = fitCurves(cubic, count, distance)
    if (controls) return controls
  }
  return fitCurves(cubic, MAX_CURVES, Infinity) ?? []
}

// With this many controls, however close that comes.
export const splitIntoControls = (cubic: Cubic, count: number) =>
  fitCurves(cubic, count, Infinity)!
