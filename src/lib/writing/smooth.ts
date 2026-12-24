import { distance, mix, type Point } from '@/lib/curves/bezier'

// How far apart the points of a drawn line are kept, in units.
export const STEP = 3
const SAME_PLACE = 0.5

export interface DrawnPoint extends Point {
  // How wide the stroke is there, of its weight.
  share: number
}

const mixDrawn = (from: DrawnPoint, to: DrawnPoint, t: number): DrawnPoint => ({
  ...mix(from, to, t),
  share: from.share + (to.share - from.share) * t,
})

// A pen that rests leaves the widest of what it pressed.
const joinRests = (points: DrawnPoint[]) => {
  const joined: DrawnPoint[] = []
  for (const point of points) {
    const last = joined.at(-1)
    if (last && distance(last, point) < SAME_PLACE) {
      last.share = Math.max(last.share, point.share)
    } else {
      joined.push({ ...point })
    }
  }
  return joined
}

export const spreadEvenly = (drawn: DrawnPoint[]): DrawnPoint[] => {
  const points = joinRests(drawn)
  const spread = [points[0]!]
  let left = STEP
  for (let index = 1; index < points.length; index += 1) {
    let from = points[index - 1]!
    const to = points[index]!
    let length = distance(from, to)
    while (length >= left) {
      from = mixDrawn(from, to, left / length)
      spread.push(from)
      length = distance(from, to)
      left = STEP
    }
    left -= length
  }
  const end = points.at(-1)!
  if (spread.length > 1 && distance(spread.at(-1)!, end) < STEP / 2) {
    spread.pop()
  }
  return points.length > 1 ? [...spread, end] : spread
}

// Looks both ways, so nothing lags behind the pen, and less far near the ends,
// which stay where they are.
const smoothValues = (values: number[], reach: number) => {
  const sigma = Math.max(1e-3, reach / STEP)
  const most = Math.ceil(sigma * 2.5)
  const factors = Array.from({ length: most + 1 }, (_, step) =>
    Math.exp(-(step * step) / (2 * sigma * sigma))
  )
  return values.map((value, index) => {
    const window = Math.min(most, index, values.length - 1 - index)
    let sum = value
    let total = 1
    for (let step = 1; step <= window; step += 1) {
      const factor = factors[step]!
      sum += (values[index - step]! + values[index + step]!) * factor
      total += 2 * factor
    }
    return sum / total
  })
}

export const smoothPoints = (points: Point[], reach: number): Point[] => {
  const xs = smoothValues(
    points.map(({ x }) => x),
    reach
  )
  const ys = smoothValues(
    points.map(({ y }) => y),
    reach
  )
  return xs.map((x, index) => ({ x, y: ys[index]! }))
}

export const smoothShares = (points: DrawnPoint[], reach: number) =>
  smoothValues(
    points.map(({ share }) => share),
    reach
  )
