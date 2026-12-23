export interface Point {
  x: number
  y: number
}

export type Axis = 'x' | 'y'

// The two ends with no, one or two handles between them.
export type Curve = Point[]

const EPSILON = 1e-9

export const mix = (from: Point, to: Point, t: number): Point => ({
  x: from.x + (to.x - from.x) * t,
  y: from.y + (to.y - from.y) * t,
})
export const subtract = (a: Point, b: Point): Point => ({
  x: a.x - b.x,
  y: a.y - b.y,
})
export const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x
export const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y
export const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y)

export const directionOf = (from: Point, to: Point): Point | null => {
  const length = distance(from, to)
  return length > EPSILON
    ? { x: (to.x - from.x) / length, y: (to.y - from.y) / length }
    : null
}

export const pointAt = (curve: Curve, t: number): Point => {
  let points = curve
  while (points.length > 1) {
    points = points
      .slice(1)
      .map((point, index) => mix(points[index]!, point, t))
  }
  return points[0]!
}

export const splitAt = (curve: Curve, t: number): [Curve, Curve] => {
  const left: Curve = []
  const right: Curve = []
  let points = curve
  while (points.length > 0) {
    left.push(points[0]!)
    right.unshift(points.at(-1)!)
    points = points
      .slice(1)
      .map((point, index) => mix(points[index]!, point, t))
  }
  return [left, right]
}

// Where the curve turns back along an axis, in order.
export const findTurns = (curve: Curve, axis: Axis): number[] => {
  const values = curve.map((point) => point[axis])
  const isInside = (t: number) => t > EPSILON && t < 1 - EPSILON
  if (values.length === 3) {
    const [start, handle, end] = values as [number, number, number]
    const bend = start - 2 * handle + end
    return Math.abs(bend) < EPSILON
      ? []
      : [(start - handle) / bend].filter(isInside)
  }
  if (values.length !== 4) {
    return []
  }
  const [p0, p1, p2, p3] = values as [number, number, number, number]
  const a = p3 - 3 * p2 + 3 * p1 - p0
  const b = 2 * (p2 - 2 * p1 + p0)
  const c = p1 - p0
  if (Math.abs(a) < EPSILON) {
    return Math.abs(b) < EPSILON ? [] : [-c / b].filter(isInside)
  }
  const root = b * b - 4 * a * c
  // A double root is a flat spot and not a turn.
  if (root <= EPSILON) {
    return []
  }
  const q = -0.5 * (b + Math.sign(b || 1) * Math.sqrt(root))
  return [q / a, c / q].filter(isInside).sort((left, right) => left - right)
}

export const startDirection = (curve: Curve): Point | null => {
  for (const point of curve.slice(1)) {
    const direction = directionOf(curve[0]!, point)
    if (direction) return direction
  }
  return null
}

export const endDirection = (curve: Curve): Point | null =>
  startDirection([...curve].reverse())
