import {
  directionOf,
  distance,
  pointAt,
  type Curve,
  type Point,
} from '@/lib/curves/bezier'

const ROUNDS = 12
const MAX_SPLITS = 3
const SPLITS = [0.25, 0.35, 0.45, 0.55, 0.65, 0.75]

const placeByLength = (points: Point[]) => {
  const lengths = [0]
  for (let index = 1; index < points.length; index += 1) {
    lengths.push(
      lengths[index - 1]! + distance(points[index - 1]!, points[index]!)
    )
  }
  return lengths.map((length) => length / lengths.at(-1)!)
}

// Both handles are free: the first few points of a hand are too shaky to tell
// in which direction the curve sets off.
const solveHandles = (points: Point[], places: number[]): Curve | null => {
  const [start, end] = [points[0]!, points.at(-1)!]
  let [aa, ab, bb] = [0, 0, 0]
  const [a, b] = [
    { x: 0, y: 0 },
    { x: 0, y: 0 },
  ]
  points.forEach((point, index) => {
    const t = places[index]!
    const s = 1 - t
    const [first, second] = [3 * s * s * t, 3 * s * t * t]
    const ends = [s * s * s, t * t * t]
    const x = point.x - ends[0]! * start.x - ends[1]! * end.x
    const y = point.y - ends[0]! * start.y - ends[1]! * end.y
    aa += first * first
    ab += first * second
    bb += second * second
    a.x += first * x
    a.y += first * y
    b.x += second * x
    b.y += second * y
  })
  const determinant = aa * bb - ab * ab
  if (Math.abs(determinant) < 1e-9) return null
  const solve = (axis: 'x' | 'y') => [
    (a[axis] * bb - b[axis] * ab) / determinant,
    (b[axis] * aa - a[axis] * ab) / determinant,
  ]
  const [x, y] = [solve('x'), solve('y')]
  return [start, { x: x[0]!, y: y[0]! }, { x: x[1]!, y: y[1]! }, end]
}

const nearestPlace = (curve: Curve, point: Point, from: number) => {
  let best = from
  let least = distance(pointAt(curve, from), point)
  for (let step = 0.04; step > 0.002; step /= 2) {
    for (const t of [best - step, best + step]) {
      if (t < 0 || t > 1) continue
      const away = distance(pointAt(curve, t), point)
      if (away < least) {
        best = t
        least = away
      }
    }
  }
  return best
}

const fitOne = (points: Point[]): { curve: Curve; error: number } | null => {
  let places = placeByLength(points)
  let curve: Curve | null = null
  for (let round = 0; round < ROUNDS; round += 1) {
    curve = solveHandles(points, places)
    if (!curve) return null
    const shown = curve
    places = places.map((t, index) => nearestPlace(shown, points[index]!, t))
  }
  const error = Math.max(
    ...points.map((point, index) =>
      distance(pointAt(curve!, places[index]!), point)
    )
  )
  return { curve: curve!, error }
}

const fitPieces = (
  points: Point[],
  allowed: number,
  splits: number
): Curve[] => {
  const whole = points.length > 3 ? fitOne(points) : null
  if (whole && (whole.error <= allowed || splits === 0)) return [whole.curve]
  if (points.length < 9 || splits === 0) {
    return [whole?.curve ?? [points[0]!, points.at(-1)!]]
  }
  const errorAt = (at: number) =>
    Math.max(
      fitOne(points.slice(0, at + 1))?.error ?? Infinity,
      fitOne(points.slice(at))?.error ?? Infinity
    )
  const at = SPLITS.map((share) => {
    const index = Math.round((points.length - 1) * share)
    return { index, error: errorAt(index) }
  }).reduce((best, next) => (next.error < best.error ? next : best)).index
  return [
    ...fitPieces(points.slice(0, at + 1), allowed, splits - 1),
    ...fitPieces(points.slice(at), allowed, splits - 1),
  ]
}

const joinSmoothly = (curves: Curve[]): Curve[] => {
  const joined = curves.map((curve) => [...curve])
  for (let index = 1; index < joined.length; index += 1) {
    const [before, after] = [joined[index - 1]!, joined[index]!]
    if (before.length !== 4 || after.length !== 4) continue
    const point = after[0]!
    const direction = directionOf(before[2]!, after[1]!)
    if (!direction) continue
    const [back, on] = [distance(before[2]!, point), distance(point, after[1]!)]
    before[2] = {
      x: point.x - direction.x * back,
      y: point.y - direction.y * back,
    }
    after[1] = {
      x: point.x + direction.x * on,
      y: point.y + direction.y * on,
    }
  }
  return joined
}

// As few curves as come close enough to a line drawn by hand.
export const fitFreehand = (points: Point[], allowed: number): Curve[] =>
  joinSmoothly(fitPieces(points, allowed, MAX_SPLITS))
