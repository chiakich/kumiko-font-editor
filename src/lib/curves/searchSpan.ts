import {
  cross,
  deviationBetween,
  distance,
  dot,
  mix,
  pointAt,
  roundPoint,
  subtract,
  tracePoints,
  type Curve,
  type Point,
} from '@/lib/curves/bezier'
import {
  fitCubicToSpan,
  lengthOf,
  moveAlong,
  placeHandle,
  spanEnds,
} from '@/lib/curves/fitSpan'

const SHARES = [0.01, 0.03, 0.07, 0.14, 0.24, 0.36, 0.5, 0.65, 0.82, 1]
const TRACE_STEPS = 12
const LENGTH_ROUNDS = 12
const PLACE_ROUNDS = 40
const FIT_ROUNDS = 6
// More handles than this take too long to move one by one.
const MAX_MOVED = 6
const GOOD_ENOUGH = 3
// Holds a handle that nothing else holds.
const GUIDE_WEIGHT = 0.01
const FAR_OFF = 10
const DETOUR_COST = 0.25
// How far to the side, for each unit, a way back may go. The tip of a stroke
// turns less sharply.
const BACK_SLOPE = 0.14
const MAX_TRACED = 200
// A corner of this many degrees counts as much as one unit off.
const DEGREES_PER_UNIT = 4

interface Target {
  kind: 'cubic' | 'quadratic'
  start: Point
  end: Point
  outline: Point[]
  // Points on the lines as well, not only at their ends.
  samples: Point[]
}

interface Fit {
  handles: Point[]
  error: number
}

// One segment of the kind, which for quadratic handles is several curves.
export const toCurves = (
  kind: Target['kind'],
  start: Point,
  handles: Point[],
  end: Point
): Curve[] => {
  if (kind === 'cubic') return [[start, ...handles, end]]
  let from = start
  return handles.map((handle, index) => {
    const next = handles[index + 1]
    const curve = [from, handle, next ? mix(handle, next, 0.5) : end]
    from = curve[2]!
    return curve
  })
}

// How far handles go straight back, which a curve hardly shows in its length.
const measureBackSteps = (points: Point[]) =>
  points.slice(2).reduce((sum, point, index) => {
    const step = subtract(points[index + 1]!, points[index]!)
    const next = subtract(point, points[index + 1]!)
    const size = Math.hypot(step.x, step.y)
    const nextSize = Math.hypot(next.x, next.y)
    const aside = Math.abs(cross(step, next)) / (size || 1)
    return dot(step, next) < 0 && aside <= Math.max(1, nextSize * BACK_SLOPE)
      ? sum + Math.min(size, nextSize)
      : sum
  }, 0)

const measure = (target: Target, handles: Point[]): Fit => {
  const { kind, start, end, outline } = target
  const steps = kind === 'cubic' ? TRACE_STEPS * 2 : TRACE_STEPS
  const line = toCurves(kind, start, handles, end).flatMap((curve) =>
    tracePoints(curve, steps)
  )
  const error = deviationBetween(outline, line)
  if (kind === 'cubic') return { handles, error }
  // A curve that runs back over itself stays near the outline, but is longer.
  const detour = Math.max(0, lengthOf(line) - lengthOf(outline))
  const back = measureBackSteps([start, ...handles, end])
  return { handles, error: error + (detour + back) * DETOUR_COST }
}

const pickBest = (fits: Fit[]) =>
  fits.reduce((best, next) => (next.error < best.error ? next : best))

// How far each handle may go: to where the two would meet.
const findReach = (
  { start, end }: Target,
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

type Lengths = [number, number]

const searchLengths = (
  errorOf: (lengths: Lengths) => number,
  reach: Lengths,
  start?: Lengths
) => {
  let lengths: Lengths = [0, 0]
  let error = Infinity
  const attempt = (first: number, second: number) => {
    const next: Lengths = [
      Math.min(reach[0], Math.max(1, first)),
      Math.min(reach[1], Math.max(1, second)),
    ]
    const nextError = errorOf(next)
    if (nextError >= error - 1e-6) return false
    lengths = next
    error = nextError
    return true
  }
  if (start) {
    attempt(...start)
  } else {
    for (const first of SHARES) {
      for (const second of SHARES) attempt(first * reach[0], second * reach[1])
    }
  }
  const steps = reach.map((value) => value * 0.08) as Lengths
  for (let round = 0; round < LENGTH_ROUNDS; round += 1) {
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

// How much each of the points counts at a place on the segment.
const listWeights = (kind: Target['kind'], count: number, place: number) => {
  const weights = Array.from({ length: count + 2 }, () => 0)
  if (kind === 'cubic') {
    const s = 1 - place
    return [s ** 3, 3 * s * s * place, 3 * s * place * place, place ** 3]
  }
  const index = Math.min(count - 1, Math.floor(place * count))
  const t = place * count - index
  const s = 1 - t
  const add = (handle: number, weight: number) => {
    weights[handle + 1]! += weight
  }
  const addBetween = (handle: number, weight: number) => {
    if (handle < 0) weights[0]! += weight
    else if (handle >= count - 1) weights[count + 1]! += weight
    else {
      add(handle, weight / 2)
      add(handle + 1, weight / 2)
    }
  }
  addBetween(index - 1, s * s)
  add(index, 2 * s * t)
  addBetween(index, t * t)
  return weights
}

const solve = (matrix: number[][], sides: Point[]): Point[] | null => {
  const count = sides.length
  const rows = matrix.map((row, index) => [
    ...row,
    sides[index]!.x,
    sides[index]!.y,
  ])
  for (let column = 0; column < count; column += 1) {
    let pivot = column
    for (let row = column + 1; row < count; row += 1) {
      if (Math.abs(rows[row]![column]!) > Math.abs(rows[pivot]![column]!)) {
        pivot = row
      }
    }
    ;[rows[column], rows[pivot]] = [rows[pivot]!, rows[column]!]
    const lead = rows[column]![column]!
    if (Math.abs(lead) < 1e-6) return null
    for (let row = 0; row < count; row += 1) {
      if (row === column) continue
      const share = rows[row]![column]! / lead
      rows[row] = rows[row]!.map(
        (value, index) => value - share * rows[column]![index]!
      )
    }
  }
  return rows.map((row, index) => ({
    x: row[count]! / row[index]!,
    y: row[count + 1]! / row[index]!,
  }))
}

// Points on the outline, evenly apart, one for each handle.
const listGuides = ({ samples, end }: Target, count: number) => {
  const length = lengthOf(samples)
  let total = 0
  let next = 0
  const guides: Point[] = []
  samples.forEach((point, index) => {
    if (index > 0) total += distance(samples[index - 1]!, point)
    while (next < count && total >= ((next + 0.5) / count) * length) {
      guides.push(point)
      next += 1
    }
  })
  while (guides.length < count) guides.push(end)
  return guides
}

// Least squares for all handles, with nothing said about the ends.
const fitFreely = (target: Target, count: number): Fit | null => {
  const { kind, start, end, samples } = target
  let total = 0
  let places = samples.map((point, index) => {
    if (index > 0) total += distance(samples[index - 1]!, point)
    return total
  })
  places = places.map((place) => place / (total || 1))
  const guides = listGuides(target, count)
  let best: Fit | null = null
  for (let round = 0; round < FIT_ROUNDS; round += 1) {
    const matrix = guides.map((_, row) =>
      guides.map((_, column) => (row === column ? GUIDE_WEIGHT : 0))
    )
    const sides = guides.map(({ x, y }) => ({
      x: x * GUIDE_WEIGHT,
      y: y * GUIDE_WEIGHT,
    }))
    samples.forEach((point, index) => {
      const weights = listWeights(kind, count, places[index]!)
      const rest = {
        x: point.x - weights[0]! * start.x - weights.at(-1)! * end.x,
        y: point.y - weights[0]! * start.y - weights.at(-1)! * end.y,
      }
      for (let row = 0; row < count; row += 1) {
        const weight = weights[row + 1]!
        if (!weight) continue
        sides[row]!.x += weight * rest.x
        sides[row]!.y += weight * rest.y
        for (let column = 0; column < count; column += 1) {
          matrix[row]![column]! += weight * weights[column + 1]!
        }
      }
    })
    const handles = solve(matrix, sides)
    if (!handles) break
    const fit = measure(target, handles)
    if (!best || fit.error < best.error) best = fit
    const steps = count * TRACE_STEPS
    const line = Array.from({ length: steps + 1 }, (_, step) => {
      const weights = listWeights(kind, count, step / steps)
      return [start, ...handles, end].reduce(
        (sum, point, index) => ({
          x: sum.x + point.x * weights[index]!,
          y: sum.y + point.y * weights[index]!,
        }),
        { x: 0, y: 0 }
      )
    })
    let from = 0
    places = samples.map((point) => {
      let nearest = from
      for (let step = from; step <= steps; step += 1) {
        if (distance(line[step]!, point) < distance(line[nearest]!, point)) {
          nearest = step
        }
      }
      from = nearest
      return nearest / steps
    })
  }
  return best
}

// Moves one value at a time for as long as that brings the curve closer, and
// then all of them further the way that they went.
const refine = (
  target: Target,
  values: number[],
  toHandles: (values: number[]) => Point[]
): Fit => {
  let current = values
  let best = measure(target, toHandles(values))
  if (best.handles.length > MAX_MOVED) return best
  let step = lengthOf(target.outline) * 0.06
  for (let round = 0; round < PLACE_ROUNDS && step > 0.3; round += 1) {
    const from = current
    const attempt = (next: number[]) => {
      const fit = measure(target, toHandles(next))
      if (fit.error >= best.error - 1e-6) return
      best = fit
      current = next
    }
    values.forEach((_, index) => {
      attempt(current.with(index, current[index]! + step))
      attempt(current.with(index, current[index]! - step))
    })
    if (current === from) step /= 2
    else attempt(current.map((value, index) => 2 * value - from[index]!))
  }
  return best
}

const pairUp = (values: number[]): Point[] =>
  values.flatMap((x, index) =>
    index % 2 ? [] : [{ x, y: values[index + 1]! }]
  )
const spread = (points: Point[]) => points.flatMap(({ x, y }) => [x, y])

// The ends leave as the outline does.
const fitAlongEnds = (
  target: Target,
  span: Curve[],
  count: number,
  out: Point,
  into: Point
): Fit => {
  const { start, end } = target
  const place = (lengths: Lengths, middle: Point[], move = moveAlong) => [
    move(start, out, lengths[0]),
    ...middle,
    move(end, into, lengths[1]),
  ]
  if (count > 2) {
    const starts = [
      fitFreely(target, count)?.handles ?? [],
      listGuides(target, count),
    ].filter(({ length }) => length > 0)
    const toHandles = ([first, second, ...middle]: number[]) =>
      place([Math.max(1, first!), Math.max(1, second!)], pairUp(middle))
    const fit = pickBest(
      starts.map((handles) =>
        refine(
          target,
          [
            dot(subtract(handles[0]!, start), out),
            dot(subtract(handles.at(-1)!, end), into),
            ...spread(handles.slice(1, -1)),
          ],
          toHandles
        )
      )
    ).handles
    const lengths: Lengths = [
      distance(start, fit[0]!),
      distance(end, fit.at(-1)!),
    ]
    return measure(
      target,
      place(lengths, fit.slice(1, -1).map(roundPoint), placeHandle)
    )
  }
  const length = span.reduce((sum, curve) => sum + lengthOf(curve), 0)
  const errorOf = (lengths: Lengths) =>
    measure(target, place(lengths, [])).error
  let found = searchLengths(errorOf, findReach(target, out, into, length))
  if (found.error > GOOD_ENOUGH) {
    // Handles that cross make a hook, which only some outlines have.
    const reach: Lengths = [length, length]
    const far = [
      searchLengths(errorOf, reach),
      searchLengths(errorOf, reach, found.lengths),
    ].reduce((best, next) => (next.error < best.error ? next : best))
    if (far.error < found.error / 2) found = far
  }
  const fits = [measure(target, place(found.lengths, [], placeHandle))]
  const exact = target.kind === 'cubic' && fitCubicToSpan(span)
  if (exact) fits.push(measure(target, exact.curve.slice(1, -1)))
  return pickBest(fits)
}

export interface SpanOptions {
  kind: Target['kind']
  count: number
  // How far the outline would turn, in degrees, where it was smooth.
  turnOf: (curves: Curve[]) => number
}

// Tries many places for the handles, so it finds an answer for any shape. Too
// slow for many glyphs at once.
export const searchSpan = (
  span: Curve[],
  { kind, count, turnOf }: SpanOptions
): Point[] | null => {
  const { start, end, out, into } = spanEnds(span)
  if (!out || !into) return null
  const steps = Math.max(
    2,
    Math.min(TRACE_STEPS, Math.ceil(MAX_TRACED / span.length))
  )
  const outline = span.flatMap((curve) => tracePoints(curve, steps))
  const samples = span.flatMap((curve) =>
    Array.from({ length: steps + 1 }, (_, step) => pointAt(curve, step / steps))
  )
  const target = { kind, start, end, outline, samples }
  const fit = fitAlongEnds(target, span, count, out, into)
  if (fit.error <= FAR_OFF) return fit.handles
  // Where a tip was deleted, no curve can leave as its sides did.
  const costOf = ({ handles, error }: Fit) =>
    error + turnOf(toCurves(kind, start, handles, end)) / DEGREES_PER_UNIT
  const starts = [
    fit.handles,
    fitFreely(target, count)?.handles,
    // As far from the straight way as a handle has to be to bend a curve.
    listGuides(target, count).map((point, index) =>
      mix(mix(start, end, (index + 0.5) / count), point, 1.5)
    ),
  ]
  const free = starts.flatMap((from) => {
    if (!from) return []
    const { handles } = refine(target, spread(from), pairUp)
    return [measure(target, handles.map(roundPoint))]
  })
  const best = free.reduce((one, other) =>
    costOf(other) < costOf(one) ? other : one
  )
  return costOf(best) < fit.error / 2 ? best.handles : fit.handles
}
