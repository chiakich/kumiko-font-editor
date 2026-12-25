import {
  cross,
  distance,
  dot,
  roundHandle,
  subtract,
  type HandleAnchor,
  type Point,
} from '@/lib/curves/bezier'

export type CurveKind = 'cubic' | 'quadratic'

export interface PointsToFit {
  // In order, with both ends.
  points: Point[]
  // The ways in which the curve leaves its ends; null leaves that open.
  out: Point | null
  into: Point | null
}

export interface PointsFit {
  handles: Point[]
  // The largest distance from the points.
  error: number
}

const MAX_ROUNDS = 12
const CLOSE = 0.08
const LEAST_GAIN = 0.02
const LEAST_HANDLE = 0.5
// Holds what the points leave open, as where they lie on a line.
const GUIDE_WEIGHT = 0.002

interface Unknown {
  handle: number
  way: Point
  guide: number
}

// The place, and how it moves on: once and twice.
const state = new Float64Array(6)

const evaluateCubic = (p: Point[], t: number) => {
  const s = 1 - t
  const [p0, p1, p2, p3] = p as [Point, Point, Point, Point]
  const b0 = s * s * s
  const b1 = 3 * s * s * t
  const b2 = 3 * s * t * t
  const b3 = t * t * t
  state[0] = b0 * p0.x + b1 * p1.x + b2 * p2.x + b3 * p3.x
  state[1] = b0 * p0.y + b1 * p1.y + b2 * p2.y + b3 * p3.y
  const c0 = 3 * s * s
  const c1 = 6 * s * t
  const c2 = 3 * t * t
  state[2] = c0 * (p1.x - p0.x) + c1 * (p2.x - p1.x) + c2 * (p3.x - p2.x)
  state[3] = c0 * (p1.y - p0.y) + c1 * (p2.y - p1.y) + c2 * (p3.y - p2.y)
  state[4] = 6 * (s * (p2.x - 2 * p1.x + p0.x) + t * (p3.x - 2 * p2.x + p1.x))
  state[5] = 6 * (s * (p2.y - 2 * p1.y + p0.y) + t * (p3.y - 2 * p2.y + p1.y))
}

// Several curves in a row that meet halfway between two handles.
const evaluateQuadratic = (p: Point[], place: number) => {
  const count = p.length - 2
  const index = Math.min(count - 1, Math.floor(place * count))
  const t = place * count - index
  const s = 1 - t
  const handle = p[index + 1]!
  const before = p[index]!
  const after = p[index + 2]!
  const halfStart = index > 0 ? 0.5 : 1
  const halfEnd = index < count - 1 ? 0.5 : 1
  const ax = handle.x + (before.x - handle.x) * halfStart
  const ay = handle.y + (before.y - handle.y) * halfStart
  const bx = handle.x + (after.x - handle.x) * halfEnd
  const by = handle.y + (after.y - handle.y) * halfEnd
  state[0] = s * s * ax + 2 * s * t * handle.x + t * t * bx
  state[1] = s * s * ay + 2 * s * t * handle.y + t * t * by
  state[2] = 2 * count * (s * (handle.x - ax) + t * (bx - handle.x))
  state[3] = 2 * count * (s * (handle.y - ay) + t * (by - handle.y))
  state[4] = 2 * count * count * (ax - 2 * handle.x + bx)
  state[5] = 2 * count * count * (ay - 2 * handle.y + by)
}

const weigh = (
  kind: CurveKind,
  count: number,
  place: number,
  weights: Float64Array
) => {
  weights.fill(0)
  if (kind === 'cubic') {
    const s = 1 - place
    weights[0] = s * s * s
    weights[1] = 3 * s * s * place
    weights[2] = 3 * s * place * place
    weights[3] = place * place * place
    return
  }
  const index = Math.min(count - 1, Math.floor(place * count))
  const t = place * count - index
  const s = 1 - t
  weights[index + 1] = 2 * s * t
  if (index === 0) {
    weights[0] = s * s
  } else {
    weights[index]! += (s * s) / 2
    weights[index + 1]! += (s * s) / 2
  }
  if (index === count - 1) {
    weights[count + 1] = t * t
  } else {
    weights[index + 1]! += (t * t) / 2
    weights[index + 2]! += (t * t) / 2
  }
}

const solve = (rows: number[][]): number[] | null => {
  const count = rows.length
  for (let column = 0; column < count; column += 1) {
    let pivot = column
    for (let row = column + 1; row < count; row += 1) {
      if (Math.abs(rows[row]![column]!) > Math.abs(rows[pivot]![column]!)) {
        pivot = row
      }
    }
    const lead = rows[pivot]!
    rows[pivot] = rows[column]!
    rows[column] = lead
    if (Math.abs(lead[column]!) < 1e-9) return null
    for (let row = 0; row < count; row += 1) {
      if (row === column) continue
      const share = rows[row]![column]! / lead[column]!
      if (share === 0) continue
      for (let at = column; at <= count; at += 1) {
        rows[row]![at]! -= share * lead[at]!
      }
    }
  }
  return rows.map((row, index) => row[count]! / row[index]!)
}

// Moves every place to the nearest one on the curve; gives the error before.
const project = (
  kind: CurveKind,
  controls: Point[],
  points: Point[],
  places: Float64Array
) => {
  const evaluate = kind === 'cubic' ? evaluateCubic : evaluateQuadratic
  let error = 0
  for (let index = 1; index < points.length - 1; index += 1) {
    const t = places[index]!
    evaluate(controls, t)
    const dx = state[0]! - points[index]!.x
    const dy = state[1]! - points[index]!.y
    error = Math.max(error, dx * dx + dy * dy)
    const speed = state[2]! * state[2]! + state[3]! * state[3]!
    const slope = speed + dx * state[4]! + dy * state[5]!
    const step = (dx * state[2]! + dy * state[3]!) / Math.max(slope, speed / 2)
    if (Number.isFinite(step)) {
      places[index] = Math.min(1, Math.max(0, t - step))
    }
  }
  return Math.sqrt(error)
}

const measure = (
  kind: CurveKind,
  controls: Point[],
  points: Point[],
  from: Float64Array
) => {
  const places = from.slice()
  let error = project(kind, controls, points, places)
  for (let round = 0; round < 3; round += 1) {
    error = Math.min(error, project(kind, controls, points, places))
  }
  return error
}

const listPlaces = (points: Point[]) => {
  const places = new Float64Array(points.length)
  for (let index = 1; index < points.length; index += 1) {
    places[index] =
      places[index - 1]! + distance(points[index - 1]!, points[index]!)
  }
  const length = places.at(-1)!
  for (let index = 1; index < points.length; index += 1) {
    places[index]! /= length
  }
  return { places, length }
}

// One handle that has to lie where the two ends meet.
const placeOnly = ({ points, out, into }: PointsToFit): Point | null => {
  const [start, end] = [points[0]!, points.at(-1)!]
  const turn = cross(out!, into!)
  if (Math.abs(turn) < 1e-4) return null
  const gap = subtract(end, start)
  const first = cross(gap, into!) / turn
  const second = cross(gap, out!) / turn
  return first > LEAST_HANDLE && second > LEAST_HANDLE
    ? { x: start.x + out!.x * first, y: start.y + out!.y * first }
    : null
}

// The curve with so many handles that comes closest to the points, on whole
// units. Cubic curves always have two handles.
export const fitPoints = (
  kind: CurveKind,
  count: number,
  target: PointsToFit,
  goodEnough = CLOSE
): PointsFit | null => {
  const { points, out, into } = target
  const { places, length } = listPlaces(points)
  if (!(length > 0)) return null
  const [start, end] = [points[0]!, points.at(-1)!]
  const wayOf = (handle: number) =>
    handle === 0 ? out : handle === count - 1 ? into : null
  const anchorsOf = (handle: number): HandleAnchor[] => [
    ...(handle === 0 && out ? [{ point: start, direction: out }] : []),
    ...(handle === count - 1 && into ? [{ point: end, direction: into }] : []),
  ]
  const roundAll = (handles: Point[]) =>
    handles.map((handle, index) => {
      const anchors = anchorsOf(index)
      return anchors.length > 0
        ? roundHandle(handle, anchors)
        : { x: Math.round(handle.x), y: Math.round(handle.y) }
    })
  if (count === 1 && out && into) {
    const only = placeOnly(target)
    if (!only) return null
    const handles = roundAll([only])
    return {
      handles,
      error: measure(kind, [start, ...handles, end], points, places),
    }
  }

  const bases: Point[] = []
  const unknowns: Unknown[] = []
  for (let handle = 0; handle < count; handle += 1) {
    const way = wayOf(handle)
    if (way) {
      bases.push(handle === 0 ? start : end)
      unknowns.push({ handle, way, guide: length / (count + 1) })
      continue
    }
    const share = (handle + 1) / (count + 1)
    const near = points[Math.round(share * (points.length - 1))]!
    bases.push({ x: 0, y: 0 })
    unknowns.push({ handle, way: { x: 1, y: 0 }, guide: near.x })
    unknowns.push({ handle, way: { x: 0, y: 1 }, guide: near.y })
  }
  const fixed = new Map<number, number>()
  const weights = new Float64Array(count + 2)

  const solveHandles = (): Point[] | null => {
    const open = unknowns.flatMap((unknown, index) =>
      fixed.has(index) ? [] : [{ ...unknown, index }]
    )
    const held = bases.map((base) => ({ ...base }))
    for (const [index, value] of fixed) {
      const { handle, way } = unknowns[index]!
      held[handle]!.x += way.x * value
      held[handle]!.y += way.y * value
    }
    if (open.length === 0) return held
    const hold = GUIDE_WEIGHT * points.length
    const size = open.length
    const rows = open.map(({ guide }, row) => {
      const cells = Array.from({ length: size + 1 }, () => 0)
      cells[row] = hold
      cells[size] = guide * hold
      return cells
    })
    for (let at = 1; at < points.length - 1; at += 1) {
      weigh(kind, count, places[at]!, weights)
      let x =
        points[at]!.x - weights[0]! * start.x - weights[count + 1]! * end.x
      let y =
        points[at]!.y - weights[0]! * start.y - weights[count + 1]! * end.y
      for (let handle = 0; handle < count; handle += 1) {
        x -= weights[handle + 1]! * held[handle]!.x
        y -= weights[handle + 1]! * held[handle]!.y
      }
      for (let row = 0; row < size; row += 1) {
        const one = open[row]!
        const weight = weights[one.handle + 1]!
        if (weight === 0) continue
        const cells = rows[row]!
        cells[size]! += weight * (one.way.x * x + one.way.y * y)
        for (let column = 0; column < size; column += 1) {
          const other = open[column]!
          cells[column]! +=
            weight * weights[other.handle + 1]! * dot(one.way, other.way)
        }
      }
    }
    const values = solve(rows)
    if (!values) return null
    let isAgain = false
    values.forEach((value, index) => {
      const { handle, way, index: unknown } = open[index]!
      if (wayOf(handle) && !(value >= LEAST_HANDLE && value <= length)) {
        fixed.set(unknown, value > length ? length : LEAST_HANDLE)
        isAgain = true
      }
      held[handle]!.x += way.x * value
      held[handle]!.y += way.y * value
    })
    return isAgain ? solveHandles() : held
  }

  let best: PointsFit | null = null
  let last = Infinity
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    fixed.clear()
    const handles = solveHandles()
    if (!handles || !handles.every(({ x, y }) => Number.isFinite(x + y))) break
    const controls = [start, ...handles, end]
    const before = places.slice()
    const error = project(kind, controls, points, places)
    if (error < last) best = { handles, error }
    else places.set(before)
    if (error < goodEnough || last - error < last * LEAST_GAIN) break
    last = error
  }
  if (!best) return null
  const handles = roundAll(best.handles)
  return {
    handles,
    error: measure(kind, [start, ...handles, end], points, places),
  }
}

// The largest distance of the points from a curve that starts and ends there.
export const measureFit = (
  kind: CurveKind,
  handles: Point[],
  points: Point[]
) =>
  measure(
    kind,
    [points[0]!, ...handles, points.at(-1)!],
    points,
    listPlaces(points).places
  )
