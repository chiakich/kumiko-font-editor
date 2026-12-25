import {
  cross,
  directionOf,
  distance,
  dot,
  subtract,
  turnBetween,
  type Axis,
  type Point,
} from '@/lib/curves/bezier'
import {
  wayInto,
  wayOut,
  wrap,
  type Trail,
  type Way,
} from '@/lib/curves/simplify/trail'
import { farthestFrom, thinOut } from '@/lib/curves/simplify/thinOut'

const RADIANS = Math.PI / 180
// Points as close as this come from a picture, and none of them means much.
const TRACED_SPACING = 3.5
const TRACED_POINTS = 12
const TRACED_NOISE = 1.05
const MAX_CHAMFER = 3
// How far a chord may leave the curve that it stands for.
const FACET = 0.6
// Sideways, for each unit ahead.
const GENTLE = 0.06
const BESIDE = [-4, -3, -2, -1, 1, 2, 3, 4]
// Where the outline goes on turning just so.
const ROUND_FACET = 1.6
const MAX_ROUND_TURN = 16
const MAX_FACET_TURN = 38
const LEAST_SINGLE_TURN = 14
const LEAST_SURE_TURN = 8
const DOMINANT = 2.2
const FLAT = 2.5
const MAX_ROUNDED_TURN = 20
const MAX_SHORT_TURN = 45
const STRAIGHT_SLACK = 0.5
// Next to the straight parts beside it, which on a curve are about as long.
const LINE_RATIO = 3
const LEVEL_LINE_RATIO = 1.7
// A point that is off by chance must not cut those short.
const LOOSE = 1.4
const MISSES = 3
const LEAST_BULGE = 1
const LEAST_REACH = 6

export interface Stretch {
  from: number
  // Counted on past the last place where it runs over the start.
  to: number
}

export interface Extreme {
  place: number
  axis: Axis
  isHighest: boolean
}

export interface Marks {
  corners: Set<number>
  straights: Stretch[]
  extremes: Extreme[]
  // Smooth knots that somebody set level or upright.
  aligned: Set<number>
  // How far the points of a picture lie beside its edge; 0 for a drawing.
  noise: number
}

// Two points beside a corner that the picture has cut off.
const withoutChamfers = (points: Point[], vertices: number[]) => {
  const kept = [...vertices]
  for (let at = 1; at + 2 < kept.length; at += 1) {
    const [before, first, second, after] = kept
      .slice(at - 1, at + 3)
      .map((index) => points[index]!) as [Point, Point, Point, Point]
    if (distance(first, second) > MAX_CHAMFER) continue
    const [into, across, out] = [
      directionOf(before, first),
      directionOf(first, second),
      directionOf(second, after),
    ]
    if (!into || !across || !out) continue
    if (cross(into, across) * cross(across, out) <= 0) continue
    if (turnBetween(into, out) < MAX_FACET_TURN) continue
    const isFirstNearer = distance(before, first) > distance(second, after)
    kept.splice(isFirstNearer ? at + 1 : at, 1)
  }
  return kept
}

const median = (values: number[]) =>
  [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0

export const readNoise = (gaps: number[]) => {
  if (gaps.length < TRACED_POINTS) return 0
  return median(gaps) <= TRACED_SPACING ? TRACED_NOISE : 0
}

// Whether two curves, or a line and a curve, meet without a corner.
const isSmoothJoin = (
  into: Way,
  out: Way,
  isMeantSmooth: boolean,
  isLikeBeside: () => boolean
) => {
  const turn = turnBetween(into.direction, out.direction)
  const rounding = (0.8 / into.reach + 0.8 / out.reach) / RADIANS
  return (
    turn <= FLAT + Math.min(MAX_ROUNDED_TURN, rounding) ||
    (isMeantSmooth && turn <= MAX_ROUNDED_TURN) ||
    // Handles as short as that say little about where a curve goes.
    (turn <= FLAT + Math.min(MAX_SHORT_TURN, rounding) && isLikeBeside())
  )
}

interface Run {
  // Places, counted on past the last one.
  from: number
  to: number
  isWhole: boolean
}

const listLineRuns = ({ steps, closed }: Trail): Run[] => {
  const count = steps.length
  if (steps.every(({ isLine }) => isLine)) {
    return [{ from: 0, to: count, isWhole: closed }]
  }
  const runs: Run[] = []
  const first = closed ? steps.findIndex(({ isLine }) => !isLine) : 0
  let from: number | null = null
  for (let at = first; at <= first + count; at += 1) {
    const isLine = at < first + count && steps[wrap(at, count)]!.isLine
    if (isLine) from ??= at
    else if (from !== null) {
      runs.push({ from, to: at, isWhole: false })
      from = null
    }
  }
  return runs
}

const readRun = (trail: Trail, run: Run, marks: Marks, knownNoise: number) => {
  const count = trail.places.length
  const pointAt = (place: number) => trail.places[wrap(place, count)]!
  let { from, to } = run
  if (run.isWhole) {
    // A loop has to be opened at a point that surely is one.
    const start = trail.places[0]!
    let most = 0
    trail.places.forEach((point, index) => {
      if (distance(point, start) > most) {
        most = distance(point, start)
        from = index
      }
    })
    to = from + count
  }
  const points = Array.from({ length: to - from + 1 }, (_, index) =>
    pointAt(from + index)
  )
  const gaps = points.slice(1).map((point, i) => distance(points[i]!, point))
  const noise = Math.max(readNoise(gaps), knownNoise)
  const isTraced = noise > 0
  const facet = isTraced ? noise * 1.4 : FACET
  const slack = isTraced ? noise * 1.35 : STRAIGHT_SLACK
  marks.noise = Math.max(marks.noise, noise)
  let vertices = points.map((_, index) => index)
  if (isTraced) {
    const middle = run.isWhole
      ? points.reduce(
          (best, point, index) =>
            distance(point, points[0]!) > distance(points[best]!, points[0]!)
              ? index
              : best,
          0
        )
      : 0
    vertices = middle
      ? [
          ...thinOut(points.slice(0, middle + 1), noise),
          ...thinOut(points.slice(middle), noise)
            .slice(1)
            .map((index) => index + middle),
        ]
      : thinOut(points, noise)
  }
  if (isTraced) vertices = withoutChamfers(points, vertices)
  const last = vertices.length - 1
  const chord = (index: number) => {
    const at = run.isWhole ? wrap(index, last) : index
    const [start, end] = [points[vertices[at]!], points[vertices[at + 1]!]]
    const way = start && end && directionOf(start, end)
    return way ? { way, length: distance(start, end) } : null
  }
  const turnOf = (index: number) => {
    const [into, out] = [chord(index - 1), chord(index)]
    return into && out
      ? Math.atan2(cross(into.way, out.way), dot(into.way, out.way))
      : 0
  }
  const isCorner = (index: number) => {
    const [into, out] = [chord(index - 1), chord(index)]
    if (!into || !out) return true
    const turn = turnOf(index)
    const size = Math.abs(turn)
    if (size > MAX_FACET_TURN * RADIANS) return true
    const shorter = Math.min(into.length, out.length)
    const [before, after] = [index - 1, index + 1].map(
      (other) => turnOf(other) * Math.sign(turn)
    ) as [number, number]
    const isRound =
      size < MAX_ROUND_TURN * RADIANS && Math.min(before, after) > size / 2
    if ((shorter * size) / 8 > (isRound ? ROUND_FACET : facet)) return true
    const beside = Math.max(0, before, after)
    // As much as whole units can turn the two.
    const doubt = 1.4 / into.length + 1.4 / out.length
    return (
      size > LEAST_SINGLE_TURN * RADIANS &&
      size - doubt > Math.max(LEAST_SURE_TURN * RADIANS, DOMINANT * beside)
    )
  }
  const stops: number[] = run.isWhole ? [] : [0]
  for (let index = run.isWhole ? 0 : 1; index < last; index += 1) {
    if (isCorner(index)) {
      marks.corners.add(wrap(from + vertices[index]!, count))
      stops.push(index)
    }
  }
  if (!run.isWhole) stops.push(last)
  else if (stops.length > 0) stops.push(stops[0]! + last)

  const placeOf = (index: number) =>
    index >= last && run.isWhole
      ? vertices[index - last]! + points.length - 1
      : vertices[index]!
  const isStraight = (start: number, end: number, share = 1) => {
    const [first, final] = [placeOf(start), placeOf(end)]
    const between = Array.from({ length: final - first - 1 }, (_, index) =>
      pointAt(from + first + 1 + index)
    )
    return (
      farthestFrom(between, pointAt(from + first), pointAt(from + final))
        .most <=
      slack * share
    )
  }
  const findStraights = (start: number, end: number) => {
    if (end <= start) return
    const add = (first: number, final: number) =>
      marks.straights.push({
        from: from + placeOf(first),
        to: from + placeOf(final),
      })
    if (isStraight(start, end)) {
      add(start, end)
      return
    }
    const done = new Set<number>()
    const order = Array.from({ length: end - start }, (_, i) => start + i).sort(
      (one, other) => (chord(other)?.length ?? 0) - (chord(one)?.length ?? 0)
    )
    for (const index of order) {
      if (done.has(index)) continue
      let [first, final] = [index, index + 1]
      while (final < end && !done.has(final) && isStraight(first, final + 1)) {
        final += 1
      }
      while (
        first > start &&
        !done.has(first - 1) &&
        isStraight(first - 1, final)
      ) {
        first -= 1
      }
      const [a, b] = [
        pointAt(from + placeOf(first)),
        pointAt(from + placeOf(final)),
      ]
      const length = distance(a, b)
      if (length < 8) break
      const way = directionOf(a, b)!
      let [left, right] = [first, final]
      for (let at = first - 1; at >= start && left - at <= MISSES; at -= 1) {
        if (isStraight(at, first, LOOSE)) left = at
      }
      for (let at = final + 1; at <= end && at - right <= MISSES; at += 1) {
        if (isStraight(final, at, LOOSE)) right = at
      }
      const beside = [
        [pointAt(from + placeOf(left)), a],
        [b, pointAt(from + placeOf(right))],
      ].flatMap(([one, other]) => {
        const direction = directionOf(one!, other!)
        return direction ? [{ direction, size: distance(one!, other!) }] : []
      })
      const turn = Math.max(
        0,
        ...beside.map((other) => turnBetween(way, other.direction) * RADIANS)
      )
      const near = Math.max(...beside.map(({ size }) => size))
      const isLevel = a.x === b.x || a.y === b.y
      if (
        (length * turn) / 8 > slack * 2 ||
        length > near * (isLevel ? LEVEL_LINE_RATIO : LINE_RATIO)
      ) {
        for (let at = first; at < final; at += 1) done.add(at)
        add(first, final)
      }
    }
  }
  if (stops.length === 0) findStraights(0, last)
  stops.slice(1).forEach((stop, index) => findStraights(stops[index]!, stop))
}

// Goes along a smooth stretch and notes where it turns back.
const findExtremes = (trail: Trail, from: number, to: number, marks: Marks) => {
  const count = trail.places.length
  const trace: Array<Point & { place: number; isPlace: boolean }> = []
  for (let at = from; at <= to; at += 1) {
    const place = trail.places[wrap(at, count)]!
    trace.push({ x: place.x, y: place.y, place: at, isPlace: true })
    if (at === to) break
    const { inner } = trail.steps[wrap(at, trail.steps.length)]!
    inner.forEach(({ x, y }, index) =>
      trace.push({
        x,
        y,
        place: index < inner.length / 2 ? at : at + 1,
        isPlace: false,
      })
    )
  }
  for (const axis of ['x', 'y'] as const) {
    let high = 0
    let low = 0
    let heading = 0
    const note = (at: number, isHighest: boolean) => {
      const value = trace[at]![axis]
      let end = at
      while (Math.abs((trace[end + 1]?.[axis] ?? Infinity) - value) < 0.01) {
        end += 1
      }
      const middle = {
        x: (trace[at]!.x + trace[end]!.x) / 2,
        y: (trace[at]!.y + trace[end]!.y) / 2,
      }
      let best: number | null = null
      for (let index = at; index <= end; index += 1) {
        const near = trace[index]!
        const candidate = near.isPlace ? index : null
        if (
          candidate !== null &&
          (best === null ||
            distance(near, middle) < distance(trace[best]!, middle))
        ) {
          best = candidate
        }
      }
      if (best === null) {
        // Handles on whole units can lift a curve a little above its point.
        const { place } = trace[at]!
        const near = trail.places[wrap(place, count)]!
        if (
          Math.abs(near[axis] - value) > 0.6 ||
          distance(near, trace[at]!) > 12
        ) {
          return
        }
        marks.extremes.push({ place, axis, isHighest })
        return
      }
      marks.extremes.push({ place: trace[best]!.place, axis, isHighest })
    }
    trace.forEach((point, index) => {
      const value = point[axis]
      if (value > trace[high]![axis]) high = index
      if (value < trace[low]![axis]) low = index
      if (heading >= 0 && trace[high]![axis] - value >= LEAST_BULGE) {
        if (
          heading > 0 ||
          trace[high]![axis] - trace[0]![axis] >= LEAST_BULGE
        ) {
          note(high, true)
        }
        heading = -1
        low = index
      } else if (heading <= 0 && value - trace[low]![axis] >= LEAST_BULGE) {
        if (heading < 0 || trace[0]![axis] - trace[low]![axis] >= LEAST_BULGE) {
          note(low, false)
        }
        heading = 1
        high = index
      }
    })
  }
}

export const isAlong = ({ x, y }: Point, axis: Axis) =>
  Math.abs(axis === 'x' ? y : x) < 1e-6

// Whether the outline turns at a place about as much as at the ones beside it.
const isTurningAlike = ({ places, closed }: Trail, place: number) => {
  const turnAt = (at: number) => {
    const [before, point, after] = [at - 1, at, at + 1].map((one) =>
      closed ? places[wrap(one, places.length)] : places[one]
    )
    const into = before && point && directionOf(before, point)
    const out = point && after && directionOf(point, after)
    return into && out ? Math.atan2(cross(into, out), dot(into, out)) : 0
  }
  const turn = turnAt(place)
  const doubt = [place - 1, place + 1]
    .map((other) =>
      distance(places[wrap(other, places.length)]!, places[place]!)
    )
    .reduce((sum, length) => sum + 1 / Math.max(1, length), 0)
  const beside = [place - 1, place + 1].map(
    (other) => turnAt(other) * Math.sign(turn)
  )
  return (
    Math.abs(turn) <= MAX_FACET_TURN * RADIANS &&
    Math.abs(turn) - doubt <= DOMINANT * Math.max(...beside)
  )
}

export const readMarks = (trail: Trail, knownNoise = 0): Marks => {
  const { places, steps, closed, knots, contour } = trail
  const count = places.length
  const marks: Marks = {
    corners: new Set(),
    straights: [],
    extremes: [],
    aligned: new Set(),
    noise: 0,
  }
  const upright = new Map<number, Axis>()
  for (let place = 0; place < count; place += 1) {
    if (!closed && (place === 0 || place === count - 1)) {
      marks.corners.add(place)
      continue
    }
    const before = steps[wrap(place - 1, steps.length)]!
    const after = steps[place]!
    if (before.isLine && after.isLine) continue
    const [into, out] = [wayInto(before), wayOut(after)]
    const knot = knots[place]
    const isSmooth = knot !== null && contour.knots[knot!]!.smooth === true
    if (
      !into ||
      !out ||
      !isSmoothJoin(into, out, isSmooth, () => isTurningAlike(trail, place))
    ) {
      marks.corners.add(place)
    } else if (
      knot !== null &&
      Math.min(into.reach, out.reach) >= LEAST_REACH
    ) {
      const axis = (['x', 'y'] as const).find(
        (one) => isAlong(into.direction, one) && isAlong(out.direction, one)
      )
      if (axis) upright.set(place, axis)
    }
  }
  for (const [place, axis] of upright) {
    // On whole units a gentle curve has many of them, and none is meant.
    const isGentle = BESIDE.some((step) => {
      const at = wrap(place + step, count)
      if (upright.get(at) !== axis) return false
      const { x, y } = subtract(places[at]!, places[place]!)
      const [along, across] = axis === 'x' ? [x, y] : [y, x]
      return Math.abs(across) < Math.abs(along) * GENTLE
    })
    if (!isGentle) marks.aligned.add(place)
  }
  listLineRuns(trail).forEach((run) => readRun(trail, run, marks, knownNoise))
  return marks
}

// Apart, as the corners of all masters have to be known.
export const readExtremes = (trail: Trail, corners: number[], marks: Marks) => {
  const count = trail.places.length
  if (corners.length === 0) {
    const most = Math.max(...trail.places.map(({ x }) => x))
    const ends = trail.places.flatMap(({ x, y }, place) =>
      x === most ? [{ place, y }] : []
    )
    const middle = ends.reduce((sum, { y }) => sum + y, 0) / ends.length
    const start = ends.reduce((best, end) =>
      Math.abs(end.y - middle) < Math.abs(best.y - middle) ? end : best
    ).place
    marks.extremes.push({ place: start, axis: 'x', isHighest: true })
    findExtremes(trail, start, start + count, marks)
    return
  }
  corners.forEach((corner, index) => {
    const next = corners[index + 1]
    if (next !== undefined) findExtremes(trail, corner, next, marks)
    else if (trail.closed) {
      findExtremes(trail, corner, corners[0]! + count, marks)
    }
  })
}
