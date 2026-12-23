import type { PathData } from '@/domain'
import { isOnCurveNode } from '@/domain/glyphGeometry'
import { cutSegment } from '@/lib/curves/addExtremes'
import {
  distance,
  mix,
  pointAt,
  roundPoint,
  tracePoints,
  type Curve,
  type Point,
} from '@/lib/curves/bezier'
import {
  listCurves,
  makeHandle,
  nextKnot,
  readContour,
  type Contour,
  type Segment,
} from '@/lib/curves/contour'

// All costs are parts of the size of a contour, so that thin and heavy strokes
// compare well: a corner lies on a corner in both.
const CLOSE = 0.12
const LIMIT = 0.2
const FAR = 0.25
const MAX_KNOTS = 150

export interface ContourFit {
  // With the points in the order of the contour it was fitted to.
  contour: Contour
  // Of that contour, where the first point of this one is.
  start: number
  isReversed: boolean
  added: number
}

export const readOwnContour = (path: PathData) =>
  path.nodes.some(isOnCurveNode) ? readContour(path) : null

export const rotateContour = (contour: Contour, start: number): Contour =>
  start === 0 || !contour.path.closed
    ? contour
    : {
        path: contour.path,
        knots: [
          ...contour.knots.slice(start),
          ...contour.knots.slice(0, start),
        ],
        segments: [
          ...contour.segments.slice(start),
          ...contour.segments.slice(0, start),
        ],
      }

// The first point stays the first in a closed contour.
export const reverseContour = ({ path, knots, segments }: Contour): Contour => {
  const reversed = knots.toReversed()
  return {
    path,
    knots: path.closed
      ? [reversed.at(-1)!, ...reversed.slice(0, -1)]
      : reversed.map((knot, index) =>
          index === 0 ? { ...knot, segmentType: 'line' } : knot
        ),
    segments: segments.toReversed().map((segment) => ({
      ...segment,
      handles: segment.handles.toReversed(),
      isChanged: true,
    })),
  }
}

const isSameKind = (one: Segment, other: Segment) =>
  one.kind === other.kind && one.handles.length === other.handles.length

// A line can become a curve without a change of the shape.
const canMeet = (one: Segment, other: Segment) =>
  isSameKind(one, other) ||
  (one.kind === 'line' && other.kind !== 'other') ||
  (other.kind === 'line' && one.kind !== 'other')

interface Place extends Point {
  // Halfway to the next knot, on the curve.
  middle: Point
}

// Measured by the box of the points given, or of the whole contour.
const listPlaces = (contour: Contour, frame?: Point[]): Place[] => {
  const middles = contour.knots.map((knot, index) => {
    if (!contour.segments[index]) return knot
    const curves = listCurves(contour, index)
    return curves.length % 2 === 0
      ? curves[curves.length / 2]![0]!
      : pointAt(curves[(curves.length - 1) / 2]!, 0.5)
  })
  const points = frame ?? [...contour.knots, ...middles]
  const xs = points.map(({ x }) => x)
  const ys = points.map(({ y }) => y)
  const [left, bottom] = [Math.min(...xs), Math.min(...ys)]
  const size = [Math.max(...xs) - left, Math.max(...ys) - bottom]
  // A straight path has no width to speak of.
  const least = Math.max(...size) / 50 || 1
  const [width, height] = size.map((value) => Math.max(value, least))
  const scale = ({ x, y }: Point) => ({
    x: (x - left) / width!,
    y: (y - bottom) / height!,
  })
  return contour.knots.map((knot, index) => ({
    ...scale(knot),
    middle: scale(middles[index]!),
  }))
}

const square = (one: Point, other: Point) =>
  (one.x - other.x) ** 2 + (one.y - other.y) ** 2

const measure = (one: Place[], other: Place[], start = 0) =>
  Math.sqrt(
    one.reduce((sum, place, index) => {
      const match = other[(index + start) % other.length]!
      return sum + square(place, match) + square(place.middle, match.middle)
    }, 0) /
      (one.length * 2)
  )

interface Candidate {
  start: number
  isReversed: boolean
  cost: number
}

const listCandidates = (base: Contour, own: Contour) => {
  const count = base.knots.length
  const places = listPlaces(base)
  const ways = own.segments.some(({ kind }) => kind === 'other')
    ? [own]
    : [own, reverseContour(own)]
  const candidates: Candidate[] = []
  ways.forEach((way, reversed) => {
    const wayPlaces = listPlaces(way)
    const starts = base.path.closed ? count : 1
    for (let start = 0; start < starts; start += 1) {
      const canFit = base.segments.every((segment, index) =>
        canMeet(segment, way.segments[(index + start) % way.segments.length]!)
      )
      if (canFit) {
        candidates.push({
          start,
          isReversed: reversed === 1,
          cost: measure(places, wayPlaces, start),
        })
      }
    }
  })
  return {
    ways,
    candidates: candidates.toSorted((a, b) => a.cost - b.cost),
    now: candidates.find(({ start, isReversed }) => !start && !isReversed),
  }
}

// Whether the points of two contours with the same structure seem to belong
// together as they are. Asks for less proof than a repair does.
export const haveMatchingPoints = (one: PathData, other: PathData) => {
  const [base, own] = [readOwnContour(one), readOwnContour(other)]
  if (!base || !own) return base === own
  const { candidates, now } = listCandidates(base, own)
  const best = candidates[0]
  return (
    !best ||
    !now ||
    !(best.cost < 0.3 && now.cost > FAR && now.cost > best.cost * 2)
  )
}

const fitSameCount = (base: Contour, own: Contour): ContourFit | null => {
  const count = base.knots.length
  const { ways, candidates, now } = listCandidates(base, own)
  const [best, next] = candidates
  if (!best) return null
  const toFit = ({ start, isReversed }: Candidate): ContourFit => ({
    contour: rotateContour(ways[isReversed ? 1 : 0]!, start),
    start: (count - start) % count,
    isReversed,
    added: 0,
  })
  const fitsNow =
    now &&
    base.segments.every((segment, index) =>
      isSameKind(segment, own.segments[index]!)
    )
  // Masters may differ a lot, so what fits is only questioned when another way
  // is far better.
  const isWrong =
    now && best.cost < CLOSE && now.cost > FAR && now.cost > best.cost * 3
  if (fitsNow && !isWrong) return toFit(now)
  const isClear =
    best.cost < LIMIT && (!next || next.cost > best.cost * 1.5 + 0.05)
  return isClear ? toFit(best) : null
}

const lengthOf = (curves: Curve[]) =>
  curves
    .flatMap((curve) => {
      const points = curve.length > 2 ? tracePoints(curve, 12) : curve
      return points
        .slice(1)
        .map((point, index) => distance(points[index]!, point))
    })
    .reduce((sum, length) => sum + length, 0)

const findPlaceAtLength = (curve: Curve, part: number) => {
  if (curve.length === 2) return part
  const steps = 40
  const points = Array.from({ length: steps + 1 }, (_, step) =>
    pointAt(curve, step / steps)
  )
  const lengths = points
    .slice(1)
    .map((point, index) => distance(points[index]!, point))
  let left = part * lengths.reduce((sum, length) => sum + length, 0)
  for (const [index, length] of lengths.entries()) {
    if (left <= length) return (index + left / (length || 1)) / steps
    left -= length
  }
  return 1
}

// Adds points where the richer contour has them, at the same part of the way.
const cutLike = (
  own: Contour,
  segment: number,
  span: Curve[][]
): { knots: Contour['knots']; segments: Segment[] } | null => {
  const { kind, handles } = own.segments[segment]!
  if (kind === 'other' || (kind === 'quadratic' && handles.length !== 1)) {
    return null
  }
  const curves = listCurves(own, segment)
  if (lengthOf(curves) < span.length * 4) return null
  const lengths = span.map(lengthOf)
  const total = lengths.reduce((sum, length) => sum + length, 0)
  let done = 0
  const cuts = lengths.slice(0, -1).map((length) => {
    done += length
    return findPlaceAtLength(curves[0]!, done / (total || 1))
  })
  if (cuts.some((cut, index) => cut <= (cuts[index - 1] ?? 0) || cut >= 1)) {
    return null
  }
  const cut = cutSegment(own, segment, curves, [cuts])
  return {
    knots: cut.knots.map((knot, index) =>
      index > 0 && kind === 'line' ? { ...knot, smooth: false } : knot
    ),
    segments: cut.segments,
  }
}

// How far the curves pass from each other, where the points tell little.
const measureMiddles = (rich: Place[], poor: Place[], indices: number[]) => {
  const count = rich.length
  const gaps = poor.map(({ middle }, at) => {
    const from = indices[at]!
    const size = (indices[(at + 1) % indices.length]! - from + count) % count
    return Math.min(
      ...Array.from({ length: size || count }, (_, step) => {
        const place = rich[(from + step) % count]!
        return Math.min(
          step === 0 ? Infinity : square(place, middle),
          square(place.middle, middle)
        )
      })
    )
  })
  return gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length
}

// Which points of the richer contour the points of the other one stand for:
// in order, and as near as possible.
const matchInOrder = (rich: Point[], poor: Point[], isClosed: boolean) => {
  const run = (places: Point[]) => {
    let costs = places.map((place, index) =>
      index === 0 ? square(place, poor[0]!) : Infinity
    )
    const from: number[][] = []
    for (const place of poor.slice(1)) {
      let best = -1
      const previous: number[] = []
      costs = places.map((richPlace, index) => {
        const before = index - 1
        if (before >= 0 && (best < 0 || costs[before]! < costs[best]!)) {
          best = before
        }
        previous.push(best)
        return best < 0 ? Infinity : costs[best]! + square(richPlace, place)
      })
      from.push(previous)
    }
    let end = costs.length - 1
    if (isClosed) end = costs.indexOf(Math.min(...costs))
    const cost = costs[end]!
    const indices = [end]
    for (const previous of from.toReversed()) {
      indices.unshift(previous[indices[0]!]!)
    }
    return { cost: Math.sqrt(cost / poor.length), indices }
  }
  if (!isClosed) return run(rich)
  let best: ReturnType<typeof run> | null = null
  rich.forEach((_, start) => {
    const { cost, indices } = run([
      ...rich.slice(start),
      ...rich.slice(0, start),
    ])
    if (Number.isFinite(cost) && (!best || cost < best.cost)) {
      best = {
        cost,
        indices: indices.map((index) => (index + start) % rich.length),
      }
    }
  })
  return best as ReturnType<typeof run> | null
}

interface Match {
  cost: number
  // Of the richer contour, for each point of the other one.
  indices: number[]
  way: Contour
  isReversed: boolean
}

const listMatches = (rich: Contour, own: Contour, first?: Match): Match[] => {
  const places = listPlaces(
    rich,
    first?.indices.map((at) => rich.knots[at]!)
  )
  return [own, reverseContour(own)]
    .flatMap((way, reversed) => {
      const wayPlaces = listPlaces(way, first && way.knots)
      const match = matchInOrder(places, wayPlaces, rich.path.closed)
      if (!match) return []
      const { indices } = match
      const cost = Math.hypot(
        match.cost,
        Math.sqrt(measureMiddles(places, wayPlaces, indices)) / 2
      )
      return [{ cost, indices, way, isReversed: reversed === 1 }]
    })
    .toSorted((a, b) => a.cost - b.cost)
}

const isClearMatch = ([best, next]: Match[]) =>
  best !== undefined &&
  best.cost <= CLOSE &&
  (!next || next.cost >= best.cost * 1.5 + 0.05)

const fitFewerPoints = (rich: Contour, own: Contour): ContourFit | null => {
  const count = rich.knots.length
  if (own.knots.length < 2 || count > MAX_KNOTS) return null
  const { closed } = rich.path
  const whole = listMatches(rich, own)
  // A point that was added and pulled out of a thin stroke changes its box.
  const isClearAtOnce = isClearMatch(whole)
  const matches = isClearAtOnce ? whole : listMatches(rich, own, whole[0])
  if (!isClearMatch(matches)) return null
  const best = matches[0]!
  const { way, indices } = best
  const isUsed = new Set(indices)
  const places = listPlaces(
    rich,
    isClearAtOnce ? undefined : indices.map((at) => rich.knots[at]!)
  )
  const ownPlaces = listPlaces(way, isClearAtOnce ? undefined : way.knots)
  const isClear = indices.every((index, at) => {
    const own = distance(ownPlaces[at]!, places[index]!)
    return places.every(
      (place, other) =>
        isUsed.has(other) || own < distance(ownPlaces[at]!, place) * 0.6
    )
  })
  if (!isClear) return null
  const knots: Contour['knots'] = []
  const segments: Segment[] = []
  for (const [at, segment] of way.segments.entries()) {
    const from = indices[at]!
    const to = indices[(at + 1) % indices.length]!
    const size = (to - from + count) % count || count
    const span = Array.from(
      { length: size },
      (_, step) => (from + step) % count
    )
    if (size === 1) {
      knots.push(way.knots[at]!)
      segments.push(segment)
      continue
    }
    if (
      span.some((index) => {
        const { kind, handles } = rich.segments[index]!
        return kind === 'quadratic' && handles.length !== 1
      })
    ) {
      return null
    }
    const cut = cutLike(
      way,
      at,
      span.map((index) => listCurves(rich, index))
    )
    if (!cut) return null
    knots.push(...cut.knots)
    segments.push(...cut.segments)
  }
  if (!closed) knots.push(way.knots.at(-1)!)
  const first = closed ? indices[0]! : 0
  const contour = rotateContour(
    { path: own.path, knots, segments },
    (count - first) % count
  )
  const canFit =
    knots.length === count &&
    rich.segments.every((segment, index) =>
      canMeet(segment, contour.segments[index]!)
    )
  return canFit
    ? {
        contour,
        start: first,
        isReversed: best.isReversed,
        added: count - own.knots.length,
      }
    : null
}

// Null when it is not clear which points belong together.
export const fitContour = (rich: Contour, own: Contour): ContourFit | null => {
  if (rich.path.closed !== own.path.closed) return null
  return rich.knots.length === own.knots.length
    ? fitSameCount(rich, own)
    : fitFewerPoints(rich, own)
}

// Lines become curves where another master has one. Null when curves of
// different kinds meet.
export const meetKinds = (contours: Contour[]) => {
  let curved = contours.map(() => 0)
  const results = contours.map((contour) => ({ ...contour }))
  for (const index of contours[0]!.segments.keys()) {
    const target = contours
      .map(({ segments }) => segments[index]!)
      .find(({ kind }) => kind !== 'line')
    if (!target) continue
    for (const [at, result] of results.entries()) {
      const segment = result.segments[index]!
      if (isSameKind(segment, target)) continue
      if (segment.kind !== 'line' || target.kind === 'other') return null
      const from = result.knots[index]!
      const to = nextKnot(result, index)
      const count = target.handles.length
      result.segments = result.segments.with(index, {
        kind: target.kind,
        handles: target.handles.map((_, handle) =>
          makeHandle(roundPoint(mix(from, to, (handle + 1) / (count + 1))))
        ),
        isChanged: true,
      })
      curved = curved.with(at, curved[at]! + 1)
    }
  }
  return { contours: results, curved }
}
