import { mix, type Curve, type Point } from '@/lib/curves/bezier'
import { normalOf } from '@/lib/corners/outline'

const MAX_STEPS = 14
const CLOSE = 1e-4

// Also beyond the ends of the curve, where it goes on in the same way.
const readCurveAt = (curve: Curve, t: number) => {
  let points = curve
  const levels: Point[][] = []
  while (points.length > 1) {
    levels.push(points)
    points = points
      .slice(1)
      .map((point, index) => mix(points[index]!, point, t))
  }
  const degree = curve.length - 1
  const [a, b] = levels.at(-1)!
  const velocity = {
    x: (b!.x - a!.x) * degree,
    y: (b!.y - a!.y) * degree,
  }
  const outer = levels.at(-2)
  const acceleration = outer
    ? {
        x:
          (outer[2]!.x - 2 * outer[1]!.x + outer[0]!.x) * degree * (degree - 1),
        y:
          (outer[2]!.y - 2 * outer[1]!.y + outer[0]!.y) * degree * (degree - 1),
      }
    : { x: 0, y: 0 }
  return { point: points[0]!, velocity, acceleration }
}

const readOffset = (curve: Curve, t: number, offset: number) => {
  const { point, velocity, acceleration } = readCurveAt(curve, t)
  const speed = Math.hypot(velocity.x, velocity.y)
  if (speed < 1e-6) return null
  const direction = { x: velocity.x / speed, y: velocity.y / speed }
  const normal = normalOf(direction, 1)
  const bend =
    (velocity.x * acceleration.y - velocity.y * acceleration.x) / speed ** 3
  const share = 1 - offset * bend
  // The circle is bigger than the curve is round.
  if (share < 0.02) return null
  return {
    point: {
      x: point.x + normal.x * offset,
      y: point.y + normal.y * offset,
    },
    velocity: { x: velocity.x * share, y: velocity.y * share },
    on: point,
    direction,
    speed,
  }
}

export interface CurveMeet {
  // Where the circle touches the first and the second curve.
  first: number
  second: number
}

// Where two curves meet, both moved to their left by the offset: the center of
// the circle that touches both.
export const meetCurves = (
  one: Curve,
  other: Curve,
  offset: number,
  guess: CurveMeet
): CurveMeet | null => {
  let { first, second } = guess
  for (let step = 0; step < MAX_STEPS; step += 1) {
    const a = readOffset(one, first, offset)
    const b = readOffset(other, second, offset)
    if (!a || !b) return null
    const gap = { x: b.point.x - a.point.x, y: b.point.y - a.point.y }
    if (Math.hypot(gap.x, gap.y) < CLOSE) {
      return first >= -0.75 && first <= 2.5 && second >= -1.5 && second <= 1.75
        ? { first, second }
        : null
    }
    const size = a.velocity.y * b.velocity.x - a.velocity.x * b.velocity.y
    if (Math.abs(size) < 1e-6) return null
    const limit = (value: number) => Math.max(-0.3, Math.min(0.3, value))
    first += limit((gap.y * b.velocity.x - gap.x * b.velocity.y) / size)
    second += limit((gap.y * a.velocity.x - gap.x * a.velocity.y) / size)
  }
  return null
}

export const readCurveEnd = (curve: Curve, t: number) => readOffset(curve, t, 0)
