import {
  cross,
  deviationBetween,
  directionOf,
  distance,
  dot,
  endDirection,
  mix,
  pointAt,
  roundHandle,
  roundPoint,
  splitAt,
  startDirection,
  subtract,
  tracePoints,
  type Curve,
  type Point,
} from '@/lib/curves/bezier'

const SAMPLES = 12
const MAX_ROUNDS = 16

interface Sample extends Point {
  t: number
}

export interface SpanFit {
  curve: Curve
  // The largest distance from the original.
  error: number
}

const lengthOf = (curve: Curve) =>
  curve.slice(1).reduce((sum, point, i) => sum + distance(curve[i]!, point), 0)

// Each curve gets the share of the parameter that it would have as a piece of
// one curve: for exact pieces the lengths of the handles at the joint tell it.
const listShares = (span: Curve[]): number[] => {
  const shares = [1]
  for (let index = 1; index < span.length; index += 1) {
    const before = span[index - 1]!
    const after = span[index]!
    const into =
      distance(before.at(-2)!, before.at(-1)!) * (before.length - 1) || 1
    const out = distance(after[0]!, after[1]!) * (after.length - 1) || 1
    shares.push((shares[index - 1]! * out) / into)
  }
  const isUsable = shares.every((share) => share > 0.02 && share < 50)
  const usable = isUsable ? shares : span.map(lengthOf)
  const total = usable.reduce((sum, share) => sum + share, 0) || 1
  return usable.map((share) => share / total)
}

const sampleSpan = (span: Curve[]): Sample[] => {
  const samples: Sample[] = []
  const shares = listShares(span)
  let done = 0
  span.forEach((curve, index) => {
    const steps = curve.length === 2 ? SAMPLES / 2 : SAMPLES
    for (let step = 1; step <= steps; step += 1) {
      const t = step / steps
      const { x, y } = pointAt(curve, t)
      samples.push({ x, y, t: done + shares[index]! * t })
    }
    done += shares[index]!
  })
  samples.pop()
  return samples
}

// Moves every sample to its nearest place on the curve; gives the error.
const project = (
  [p0, p1, p2, p3]: [Point, Point, Point, Point],
  samples: Sample[]
) => {
  let error = 0
  for (const sample of samples) {
    const t = sample.t
    const s = 1 - t
    const b0 = s * s * s
    const b1 = 3 * s * s * t
    const b2 = 3 * s * t * t
    const b3 = t * t * t
    const dx = b0 * p0.x + b1 * p1.x + b2 * p2.x + b3 * p3.x - sample.x
    const dy = b0 * p0.y + b1 * p1.y + b2 * p2.y + b3 * p3.y - sample.y
    error = Math.max(error, dx * dx + dy * dy)
    const speedX =
      3 *
      (s * s * (p1.x - p0.x) +
        2 * s * t * (p2.x - p1.x) +
        t * t * (p3.x - p2.x))
    const speedY =
      3 *
      (s * s * (p1.y - p0.y) +
        2 * s * t * (p2.y - p1.y) +
        t * t * (p3.y - p2.y))
    const bendX =
      6 * (s * (p2.x - 2 * p1.x + p0.x) + t * (p3.x - 2 * p2.x + p1.x))
    const bendY =
      6 * (s * (p2.y - 2 * p1.y + p0.y) + t * (p3.y - 2 * p2.y + p1.y))
    const slope = speedX * speedX + speedY * speedY + dx * bendX + dy * bendY
    if (slope > 1e-9) {
      const next = t - (dx * speedX + dy * speedY) / slope
      sample.t = Math.min(1, Math.max(0, next))
    }
  }
  return Math.sqrt(error)
}

const measure = (curve: Curve, samples: Sample[]) => {
  const cubic = toCubic(curve)
  const copies = samples.map((sample) => ({ ...sample }))
  for (let round = 0; round < 3; round += 1) project(cubic, copies)
  return project(cubic, copies)
}

const toCubic = (curve: Curve): [Point, Point, Point, Point] => {
  if (curve.length === 4) return curve as [Point, Point, Point, Point]
  const [start, handle, end] = curve as [Point, Point, Point]
  const third = (from: Point) => ({
    x: from.x + ((handle.x - from.x) * 2) / 3,
    y: from.y + ((handle.y - from.y) * 2) / 3,
  })
  return [start, third(start), third(end), end]
}

// Least squares for the two handle lengths, as in fitCurve.ts but for points
// whose place on the curve is nearly known.
const solveLengths = (
  start: Point,
  end: Point,
  out: Point,
  into: Point,
  samples: Sample[]
): [number, number] | null => {
  const both = dot(out, into)
  let a = 0
  let b = 0
  let c = 0
  let x = 0
  let y = 0
  for (const sample of samples) {
    const t = sample.t
    const s = 1 - t
    const b1 = 3 * s * s * t
    const b2 = 3 * s * t * t
    const atStart = s * s * s + b1
    const rest = {
      x: sample.x - start.x * atStart - end.x * (1 - atStart),
      y: sample.y - start.y * atStart - end.y * (1 - atStart),
    }
    a += b1 * b1
    b += b1 * b2 * both
    c += b2 * b2
    x += b1 * dot(rest, out)
    y += b2 * dot(rest, into)
  }
  const determinant = a * c - b * b
  if (determinant < 1e-9 * a * c) return null
  return [(x * c - y * b) / determinant, (y * a - x * b) / determinant]
}

const moveAlong = (
  { x, y }: Point,
  direction: Point,
  length: number
): Point => ({
  x: x + direction.x * length,
  y: y + direction.y * length,
})

const placeHandle = (point: Point, direction: Point, length: number) =>
  roundHandle(moveAlong(point, direction, length), [{ point, direction }])

const spanEnds = (span: Curve[]) => {
  const start = span[0]![0]!
  const end = span.at(-1)!.at(-1)!
  return {
    start,
    end,
    out: startDirection(span[0]!) ?? directionOf(start, end),
    into: endDirection(span.at(-1)!) ?? directionOf(end, start),
  }
}

// The one cubic curve that comes closest and leaves both ends as they did. Null
// where the points give no answer, as next to a very short piece.
export const fitCubicToSpan = (span: Curve[]): SpanFit | null => {
  const { start, end, out, into } = spanEnds(span)
  if (!out || !into) return null
  const samples = sampleSpan(span)
  const length = span.reduce((sum, curve) => sum + lengthOf(curve), 0)
  let best: SpanFit | null = null
  const isUsable = (value: number) => value > 0.5 && value < length
  const moving = samples.map((sample) => ({ ...sample }))
  let last = Infinity
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const lengths = solveLengths(start, end, out, into, moving)
    if (!lengths || !lengths.every(isUsable)) break
    const error = project(
      [
        start,
        moveAlong(start, out, lengths[0]),
        moveAlong(end, into, lengths[1]),
        end,
      ],
      moving
    )
    if (error < last) {
      const curve = [
        start,
        placeHandle(start, out, lengths[0]),
        placeHandle(end, into, lengths[1]),
        end,
      ]
      const roundedError = measure(curve, moving)
      if (!best || roundedError < best.error) {
        best = { curve, error: roundedError }
      }
    }
    if (error < 0.05 || last - error < 0.01) break
    last = error
  }
  return best
}

// How far each handle may go: to where the two would meet.
const findReach = (
  start: Point,
  end: Point,
  out: Point,
  into: Point,
  length: number
): [number, number] => {
  const turn = cross(out, into)
  const gap = subtract(end, start)
  const first = cross(gap, into) / turn
  const second = cross(gap, out) / turn
  return Math.abs(turn) > 0.01 && first > 0 && second > 0
    ? [Math.min(first, length), Math.min(second, length)]
    : [length, length]
}

const SHARES = [0.01, 0.03, 0.07, 0.14, 0.24, 0.36, 0.5, 0.65, 0.82, 1]
const SEARCH_STEPS = 12
const SEARCH_ROUNDS = 12
const GOOD_ENOUGH = 3

const searchLengths = (
  errorOf: (lengths: [number, number]) => number,
  reach: [number, number]
) => {
  let lengths: [number, number] = [0, 0]
  let error = Infinity
  const attempt = (first: number, second: number) => {
    const next: [number, number] = [
      Math.min(reach[0], Math.max(1, first)),
      Math.min(reach[1], Math.max(1, second)),
    ]
    const nextError = errorOf(next)
    if (nextError >= error - 1e-6) return false
    lengths = next
    error = nextError
    return true
  }
  for (const first of SHARES) {
    for (const second of SHARES) attempt(first * reach[0], second * reach[1])
  }
  const steps = reach.map((value) => value * 0.08) as [number, number]
  for (let round = 0; round < SEARCH_ROUNDS; round += 1) {
    const [first, second] = lengths
    let isBetter = false
    for (const x of [-1, 0, 1]) {
      for (const y of [-1, 0, 1]) {
        isBetter =
          attempt(first + x * steps[0], second + y * steps[1]) || isBetter
      }
    }
    if (!isBetter) {
      steps[0] /= 2
      steps[1] /= 2
    }
  }
  return { lengths, error }
}

// Tries all handle lengths, so it finds an answer for any shape. Too slow for
// many glyphs at once.
export const searchCubicForSpan = (span: Curve[]): SpanFit | null => {
  const { start, end, out, into } = spanEnds(span)
  if (!out || !into) return null
  const outline = span.flatMap((curve) => tracePoints(curve, SEARCH_STEPS))
  const length = span.reduce((sum, curve) => sum + lengthOf(curve), 0)
  const errorOf = (curve: Curve) =>
    deviationBetween(outline, tracePoints(curve, SEARCH_STEPS * 2))
  const errorOfLengths = ([first, second]: [number, number]) =>
    errorOf([
      start,
      moveAlong(start, out, first),
      moveAlong(end, into, second),
      end,
    ])
  let found = searchLengths(
    errorOfLengths,
    findReach(start, end, out, into, length)
  )
  if (found.error > GOOD_ENOUGH) {
    // Handles that cross make a hook, which only some outlines have.
    const far = searchLengths(errorOfLengths, [length, length])
    if (far.error < found.error / 2) found = far
  }
  const curves = [
    [
      start,
      placeHandle(start, out, found.lengths[0]),
      placeHandle(end, into, found.lengths[1]),
      end,
    ],
  ]
  const fit = fitCubicToSpan(span)
  if (fit) curves.push(fit.curve)
  return curves
    .map((curve) => ({ curve, error: errorOf(curve) }))
    .reduce((best, next) => (next.error < best.error ? next : best))
}

// The handle must lie where the two ends meet, or the curve leaves them in
// another direction.
export const fitQuadraticToSpan = (span: Curve[]): SpanFit | null => {
  const { start, end, out, into } = spanEnds(span)
  if (!out || !into) return null
  const turn = cross(out, into)
  if (Math.abs(turn) < 1e-6) return null
  const gap = subtract(end, start)
  const first = cross(gap, into) / turn
  const second = cross(gap, out) / turn
  if (first <= 0 || second <= 0) return null
  const handle = roundHandle(moveAlong(start, out, first), [
    { point: start, direction: out },
    { point: end, direction: into },
  ])
  const curve = [start, handle, end]
  return { curve, error: measure(curve, sampleSpan(span)) }
}

const bendQuadratic = (span: Curve[]): Curve => {
  const { start, end } = spanEnds(span)
  const outline = span.flatMap((curve) => tracePoints(curve, SEARCH_STEPS))
  const errorOf = (curve: Curve) =>
    deviationBetween(outline, tracePoints(curve, SEARCH_STEPS))
  const middle = mix(start, end, 0.5)
  // The place of the handle that takes the curve through the farthest point.
  const candidates = outline.map(({ x, y }) => ({
    x: Math.round(2 * x - middle.x),
    y: Math.round(2 * y - middle.y),
  }))
  let best: Curve = [start, middle, end]
  let error = errorOf(best)
  for (const handle of candidates) {
    const curve = [start, handle, end]
    const next = errorOf(curve)
    if (next < error) {
      best = curve
      error = next
    }
  }
  const fit = fitQuadraticToSpan(span)
  // A corner shows more than a curve that is somewhat off.
  return fit && errorOf(fit.curve) <= Math.max(2, error * 2.5)
    ? fit.curve
    : best
}

const splitSpan = (span: Curve[], count: number): Curve[][] => {
  const lengths = span.map(lengthOf)
  const total = lengths.reduce((sum, length) => sum + length, 0)
  const parts: Curve[][] = []
  let part: Curve[] = []
  let done = 0
  span.forEach((curve, index) => {
    let rest = curve
    let left = lengths[index]!
    while (parts.length < count - 1) {
      const wanted = ((parts.length + 1) * total) / count - done
      if (wanted > left) break
      const [before, after] = splitAt(rest, left > 0 ? wanted / left : 0.5)
      const joint = roundPoint(after[0]!)
      parts.push([...part, [...before.slice(0, -1), joint]])
      part = []
      rest = [joint, ...after.slice(1)]
      done += wanted
      left -= wanted
    }
    part.push(rest)
    done += left
  })
  return [...parts, part]
}

export const fitQuadraticsToSpan = (span: Curve[], count: number): Curve[] =>
  splitSpan(span, count).map(bendQuadratic)
