export interface Point {
  x: number
  y: number
}

export type Axis = 'x' | 'y'

// The two ends with no, one or two handles between them.
export type Curve = Point[]

const EPSILON = 1e-9
const LEVEL = 1e-6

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

export const roundPoint = ({ x, y }: Point): Point => ({
  x: Math.round(x),
  y: Math.round(y),
})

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

// In degrees.
export const turnBetween = (from: Point | null, to: Point | null) =>
  from && to
    ? (Math.abs(Math.atan2(cross(from, to), dot(from, to))) * 180) / Math.PI
    : 0

// The turn where one curve ends and the next one begins.
export const turnAt = (into: Curve, out: Curve) => {
  const back = endDirection(into)
  return turnBetween(back && { x: -back.x, y: -back.y }, startDirection(out))
}

export interface HandleAnchor {
  point: Point
  direction: Point
}

const NEARBY = [-2, -1, 0, 1, 2]
// A turn is easier to see than a handle that is a bit longer or shorter.
const UNITS_PER_DEGREE = 0.15

// The whole units near a handle that keep the direction from its point best.
export const roundHandle = (
  handle: Point,
  anchors: HandleAnchor[],
  unitsPerDegree = UNITS_PER_DEGREE
): Point => {
  const levelOf = (axis: Axis) =>
    anchors.find(({ direction }) => Math.abs(direction[axis]) < LEVEL)?.point[
      axis
    ]
  const listValues = (axis: Axis) => {
    const level = levelOf(axis)
    return level === undefined
      ? NEARBY.map((step) => Math.round(handle[axis]) + step)
      : [level]
  }
  let best = handle
  let lowest = Infinity
  const ys = listValues('y')
  for (const x of listValues('x')) {
    for (const y of ys) {
      const place = { x, y }
      const turn = anchors.reduce((sum, { point, direction }) => {
        const toPlace = directionOf(point, place)
        return sum + (toPlace ? turnBetween(direction, toPlace) : 180)
      }, 0)
      const cost = distance(place, handle) + turn * unitsPerDegree
      if (cost < lowest) {
        lowest = cost
        best = place
      }
    }
  }
  return best
}

export const tracePoints = (curve: Curve, steps: number): Point[] =>
  curve.length === 2
    ? [...curve]
    : Array.from({ length: steps + 1 }, (_, step) =>
        pointAt(curve, step / steps)
      )

const farthest = (points: Point[], line: Point[]) => {
  let most = 0
  for (const { x, y } of points) {
    let nearest = Infinity
    for (let index = 1; index < line.length; index += 1) {
      const from = line[index - 1]!
      const to = line[index]!
      const spanX = to.x - from.x
      const spanY = to.y - from.y
      const size = spanX * spanX + spanY * spanY
      const at = size ? ((x - from.x) * spanX + (y - from.y) * spanY) / size : 0
      const t = Math.min(1, Math.max(0, at))
      const offX = from.x + spanX * t - x
      const offY = from.y + spanY * t - y
      nearest = Math.min(nearest, offX * offX + offY * offY)
    }
    most = Math.max(most, nearest)
  }
  return Math.sqrt(most)
}

// Both ways, so that neither a bulge nor a part cut off goes unseen.
export const deviationBetween = (one: Point[], other: Point[]) =>
  Math.max(farthest(one, other), farthest(other, one))
