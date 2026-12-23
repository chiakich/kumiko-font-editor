// The two sides of a centre line, as points close to each other.

import type { StrokeNode } from '@/domain'
import {
  cross,
  directionOf,
  distance,
  dot,
  mix,
  pointAt,
  type Point,
} from '@/lib/curves/bezier'
import type { Stroke } from '@/lib/strokes/stroke'
import {
  directionAt,
  isCornerAt,
  listSegments,
  weightAlong,
  type LineSegment,
} from '@/lib/strokes/strokeLine'

export interface SidePoint extends Point {
  direction: Point
  // The way the centre line runs beside it.
  heading: Point
  // The outline goes on here after it was straight, or the reverse.
  isKnot?: boolean
}

export interface Side {
  points: SidePoint[]
  isStraight: boolean
}

// What lies between two corners of the centre line.
export interface Section {
  right: Side[]
  left: Side[]
  start: SidePoint
  end: SidePoint
  // Half the thickness there.
  startHalf: number
  endHalf: number
}

const STEPS = 20
const NUDGE = 1e-3

export const reverse = ({ x, y }: Point): Point => ({ x: -x, y: -y })
export const leftOf = ({ x, y }: Point): Point => ({ x: -y, y: x })
export const along = (point: Point, direction: Point, length: number) => ({
  x: point.x + direction.x * length,
  y: point.y + direction.y * length,
})

export const intersectLines = (
  a: Point,
  aDirection: Point,
  b: Point,
  bDirection: Point
) => {
  const turn = cross(aDirection, bDirection)
  if (Math.abs(turn) < 1e-6) return null
  const gap = { x: b.x - a.x, y: b.y - a.y }
  const first = cross(gap, bDirection) / turn
  return {
    point: along(a, aDirection, first),
    first,
    second: cross(gap, aDirection) / turn,
  }
}

const crossPieces = (a: Point, b: Point, c: Point, d: Point) => {
  const one = { x: b.x - a.x, y: b.y - a.y }
  const other = { x: d.x - c.x, y: d.y - c.y }
  const turn = cross(one, other)
  if (Math.abs(turn) < 1e-9) return null
  const gap = { x: c.x - a.x, y: c.y - a.y }
  const first = cross(gap, other) / turn
  const second = cross(gap, one) / turn
  return first >= 0 && first <= 1 && second >= 0 && second <= 1
    ? { ...mix(a, b, first), first, second }
    : null
}

const splitSections = (line: StrokeNode[]) => {
  const sections: LineSegment[][] = [[]]
  for (const segment of listSegments(line)) {
    if (distance(segment.curve[0]!, segment.curve.at(-1)!) < 0.5) {
      if (segment.curve.length === 2) continue
    }
    if (sections.at(-1)!.length > 0 && isCornerAt(line, segment.from)) {
      sections.push([])
    }
    sections.at(-1)!.push(segment)
  }
  return sections.filter((section) => section.length > 0)
}

interface Place {
  segment: number
  t: number
}

const makeSection = (
  segments: LineSegment[],
  stroke: Stroke,
  startShare: number,
  endShare: number
) => {
  const isStraight =
    segments.every(({ curve }) => curve.length === 2) || isFlat(segments)
  // A line needs fewer steps, but a changing weight bends its sides.
  const places: Array<Place & { s: number }> = []
  let length = 0
  segments.forEach(({ curve }, segment) => {
    let last = curve[0]!
    for (let step = 0; step <= STEPS; step += 1) {
      const t = step / STEPS
      const point = pointAt(curve, t)
      length += distance(last, point)
      last = point
      places.push({ segment, t, s: length })
    }
  })
  const total = length || 1
  const shareAt = (s: number) => {
    const u = Math.min(1, Math.max(0, s / total))
    const fall = (value: number) => (isStraight ? value : value ** 1.5)
    if (isStraight) return startShare + (endShare - startShare) * u
    return (1 - (1 - startShare) * fall(1 - u)) * (1 - (1 - endShare) * fall(u))
  }
  const lengthAt = ({ segment, t }: Place) => {
    const step = Math.min(STEPS - 1, Math.floor(t * STEPS))
    const index = segment * (STEPS + 1) + step
    const from = places[index]!.s
    return from + (places[index + 1]!.s - from) * (t * STEPS - step)
  }
  const chord = directionOf(
    segments[0]!.curve[0]!,
    segments.at(-1)!.curve.at(-1)!
  )
  const directionOfPlace = ({ segment, t }: Place) =>
    isStraight && chord ? chord : directionAt(segments[segment]!.curve, t)
  const halfAt = (place: Place) =>
    (weightAlong(stroke.weight, directionOfPlace(place)) *
      shareAt(lengthAt(place))) /
    2
  const sideAt = (place: Place, side: 1 | -1) =>
    along(
      pointAt(segments[place.segment]!.curve, place.t),
      leftOf(directionOfPlace(place)),
      halfAt(place) * side
    )
  const sidePointAt = (place: Place, side: 1 | -1): SidePoint => {
    const from = { ...place, t: Math.max(0, place.t - NUDGE) }
    const to = { ...place, t: Math.min(1, place.t + NUDGE) }
    const direction = directionOf(sideAt(from, side), sideAt(to, side))
    return {
      ...sideAt(place, side),
      direction: snapToAxis(direction ?? directionOfPlace(place)),
      heading: directionOfPlace(place),
    }
  }
  const placeAtLength = (s: number): Place => {
    const index = Math.max(
      1,
      places.findIndex((place) => place.s >= s)
    )
    const to = places[index]!
    const from = places[index - 1]!
    if (from.segment !== to.segment) return to
    const step = to.s - from.s
    return {
      segment: to.segment,
      t: step > 0 ? from.t + ((to.t - from.t) * (s - from.s)) / step : to.t,
    }
  }
  return {
    segments,
    isStraight,
    total,
    placeAtLength,
    places,
    halfAt,
    sidePointAt,
    lineAt: (place: Place): SidePoint => ({
      ...pointAt(segments[place.segment]!.curve, place.t),
      direction: directionOfPlace(place),
      heading: directionOfPlace(place),
    }),
  }
}

const isFlat = (segments: LineSegment[]) => {
  const start = segments[0]!.curve[0]!
  const end = segments.at(-1)!.curve.at(-1)!
  const direction = directionOf(start, end)
  return Boolean(
    direction &&
    segments.every(({ curve }) =>
      curve.every(
        (point) =>
          Math.abs(
            cross(direction, { x: point.x - start.x, y: point.y - start.y })
          ) < 0.3
      )
    )
  )
}

export const snapToAxis = ({ x, y }: Point): Point =>
  Math.abs(x) < 2e-3
    ? { x: 0, y: Math.sign(y) }
    : Math.abs(y) < 2e-3
      ? { x: Math.sign(x), y: 0 }
      : { x, y }

// Less than this is not worth a point of its own.
const MIN_BULGE = 2

// The highest, lowest and outermost points get a point in the outline.
export const markExtremes = (points: SidePoint[]): SidePoint[] => {
  for (const axis of ['x', 'y'] as const) {
    const turns = [points[0]!]
    let sign = 0
    let level: SidePoint | null = null
    for (const point of points) {
      const next = Math.sign(point.direction[axis])
      if (next === 0) {
        level ??= point
        continue
      }
      if (sign === -next && level) turns.push(level)
      sign = next
      level = null
    }
    turns.push(points.at(-1)!)
    let last = turns[0]!
    turns.slice(1, -1).forEach((turn, index) => {
      const next = turns[index + 2]!
      if (
        Math.min(
          Math.abs(turn[axis] - last[axis]),
          Math.abs(turn[axis] - next[axis])
        ) >= MIN_BULGE
      ) {
        turn.isKnot = true
        last = turn
      }
    })
  }
  return points
}

type SectionShape = ReturnType<typeof makeSection>

const findTurn = (
  shape: SectionShape,
  side: 1 | -1,
  from: Place,
  to: Place,
  axis: 'x' | 'y'
): SidePoint | null => {
  let low = from.t
  let high = to.t
  const signAt = (t: number) =>
    Math.sign(
      shape.sidePointAt({ segment: from.segment, t }, side).direction[axis]
    )
  const first = signAt(low)
  if (first === 0 || signAt(high) !== -first) return null
  for (let round = 0; round < 14; round += 1) {
    const middle = (low + high) / 2
    if (signAt(middle) === first) low = middle
    else high = middle
  }
  const place = { segment: from.segment, t: (low + high) / 2 }
  const point = shape.sidePointAt(place, side)
  const other = axis === 'x' ? 'y' : 'x'
  const direction = { x: 0, y: 0 }
  direction[other] = Math.sign(point.direction[other])
  return { ...point, direction }
}

const traceSide = (
  shape: SectionShape,
  side: 1 | -1,
  startLength: number,
  endLength: number,
  isEven: boolean
): SidePoint[] => {
  const first = shape.placeAtLength(startLength)
  const last = shape.placeAtLength(endLength)
  const places: Place[] = [
    first,
    ...shape.places.filter(({ s }) => s > startLength && s < endLength),
    last,
  ]
  const points: SidePoint[] = []
  places.forEach((place, index) => {
    const before = places[index - 1]
    if (before && before.segment === place.segment) {
      for (const axis of ['x', 'y'] as const) {
        const turn = findTurn(shape, side, before, place, axis)
        if (turn) points.push(turn)
      }
    }
    const point = shape.sidePointAt(place, side)
    const isJoint = before && before.segment !== place.segment
    if (isJoint) {
      const kinds = [before, place].map(
        ({ segment }) => shape.segments[segment]!.curve.length
      )
      // Keeps what is straight apart from the curve that it runs into.
      if (isEven && kinds[0] !== kinds[1] && points.length > 0) {
        points.at(-1)!.isKnot = true
      }
      return
    }
    points.push(point)
  })
  return markExtremes(points)
}

// Where the curve is tighter than the stroke is thick, the inner side turns
// back on itself. The loop is cut off, which leaves a corner. A line that
// crosses itself farther along is meant to.
const cutLoops = (points: SidePoint[], reach: number): Side[] => {
  const isBack = points.map(
    (point, index) =>
      dot(
        directionOf(points[Math.max(0, index - 1)]!, points[index]!) ??
          point.direction,
        point.heading
      ) < 0
  )
  const back = isBack.indexOf(true)
  if (back < 0) return [{ points, isStraight: false }]
  const isNear = (point: Point) => distance(point, points[back]!) < reach
  let start = back
  while (start > 0 && isNear(points[start - 1]!)) start -= 1
  let end = back
  while (end < points.length - 1 && isNear(points[end + 1]!)) end += 1
  for (let first = start; first < back; first += 1) {
    for (let second = end - 1; second > first + 1; second -= 1) {
      const place = crossPieces(
        points[first]!,
        points[first + 1]!,
        points[second]!,
        points[second + 1]!
      )
      if (!place) continue
      const at = { x: place.x, y: place.y }
      return [
        {
          points: [...points.slice(0, first + 1), { ...points[first]!, ...at }],
          isStraight: false,
        },
        ...cutLoops(
          [{ ...points[second + 1]!, ...at }, ...points.slice(second + 1)],
          reach
        ),
      ]
    }
  }
  const first = points[0]!
  const last = points.at(-1)!
  if (distance(first, last) < reach / 2) {
    // Nothing but a loop.
    const middle = { ...first, ...mix(first, last, 0.5) }
    return [{ points: [middle, middle], isStraight: true }]
  }
  // The loop runs off the end.
  const kept = points.filter((_, index) => !isBack[index])
  return [{ points: kept.length > 1 ? kept : points, isStraight: false }]
}

const joinInside = (into: Side[], out: Side[]) => {
  for (let one = into.length - 1; one >= 0; one -= 1) {
    const points = into[one]!.points
    for (let first = points.length - 2; first >= 0; first -= 1) {
      for (let other = 0; other < out.length; other += 1) {
        const others = out[other]!.points
        for (let second = 0; second < others.length - 1; second += 1) {
          const place = crossPieces(
            points[first]!,
            points[first + 1]!,
            others[second]!,
            others[second + 1]!
          )
          if (!place) continue
          into.splice(one + 1)
          into[one] = {
            ...into[one]!,
            points: [
              ...points.slice(0, first + 1),
              { ...points[first + 1]!, x: place.x, y: place.y },
            ],
          }
          out.splice(0, other)
          out[0] = {
            ...out[0]!,
            points: [
              { ...others[second]!, x: place.x, y: place.y },
              ...others.slice(second + 1),
            ],
          }
          return
        }
      }
    }
  }
}

const MAX_MITRE = 3

const joinOutside = (into: Side[], out: Side[], corner: Point) => {
  const from = into.at(-1)!.points.at(-1)!
  const to = out[0]!.points[0]!
  const place = intersectLines(from, from.direction, to, to.direction)
  const reach =
    MAX_MITRE * Math.max(distance(from, corner), distance(to, corner))
  if (
    !place ||
    place.first < 0 ||
    place.second > 0 ||
    distance(place.point, corner) > reach
  ) {
    return
  }
  const extend = (side: Side, point: SidePoint, isAtEnd: boolean) => {
    const tip = { ...point, ...place.point, isKnot: undefined }
    if (side.isStraight) {
      side.points[isAtEnd ? side.points.length - 1 : 0] = tip
      return
    }
    point.isKnot = true
    if (isAtEnd) side.points.push(tip)
    else side.points.unshift(tip)
  }
  extend(into.at(-1)!, from, true)
  extend(out[0]!, to, false)
}

const cutLevel = (sides: Side[], end: SidePoint, isAtEnd: boolean) => {
  const { x, y } = end.direction
  const cut = Math.abs(x) >= Math.abs(y) ? { x: 0, y: 1 } : { x: 1, y: 0 }
  const side = isAtEnd ? sides.at(-1)! : sides[0]!
  const { points } = side
  const outer = isAtEnd ? points.at(-1)! : points[0]!
  const offsetOf = (point: Point) =>
    cross(cut, { x: point.x - end.x, y: point.y - end.y }) *
    Math.sign(cross(cut, end.direction)) *
    (isAtEnd ? 1 : -1)
  const inOrder = isAtEnd ? points : points.toReversed()
  if (offsetOf(outer) > 0 && !side.isStraight) {
    let last = inOrder.length - 1
    while (last > 1 && offsetOf(inOrder[last - 1]!) > 0) last -= 1
    const inside = inOrder[last - 1]!
    const outside = inOrder[last]!
    const share = offsetOf(inside) / (offsetOf(inside) - offsetOf(outside)) || 0
    const kept = [
      ...inOrder.slice(0, last),
      {
        ...outside,
        ...mix(inside, outside, Math.min(1, Math.max(0, share))),
      },
    ]
    side.points = isAtEnd ? kept : kept.toReversed()
    return
  }
  const place = intersectLines(outer, outer.direction, end, cut)
  if (!place) return
  const tip = { ...outer, ...place.point }
  if (side.isStraight) points[isAtEnd ? points.length - 1 : 0] = tip
  else if (isAtEnd) points.push(tip)
  else points.unshift(tip)
}

// Cutting off more would leave too little of a short stroke.
const MAX_ROUND_SHARE = 0.45

export const traceSections = (stroke: Stroke): Section[] => {
  const groups = splitSections(stroke.line)
  const startShare = stroke.startWeight / 100
  const endShare = stroke.endWeight / 100
  const isRound = stroke.cut === 'round'
  const sections = groups.map((segments, index): Section => {
    const isFirst = index === 0
    const isLast = index === groups.length - 1
    const shape = makeSection(
      segments,
      stroke,
      isFirst ? startShare : 1,
      isLast ? endShare : 1
    )
    const startPlace = { segment: 0, t: 0 }
    const endPlace = { segment: segments.length - 1, t: 1 }
    const roundOff = (place: Place) =>
      Math.min(shape.halfAt(place), shape.total * MAX_ROUND_SHARE)
    const from = isRound && isFirst ? roundOff(startPlace) : 0
    const to = shape.total - (isRound && isLast ? roundOff(endPlace) : 0)
    const isEven = (!isFirst || startShare === 1) && (!isLast || endShare === 1)
    const makeSide = (side: 1 | -1): Side[] => {
      if (shape.isStraight) {
        const points = [from, to].map((length) =>
          shape.sidePointAt(shape.placeAtLength(length), side)
        )
        return [{ points, isStraight: true }]
      }
      const points = traceSide(shape, side, from, to, isEven)
      return cutLoops(points, 2 * Math.max(stroke.weight.x, stroke.weight.y))
    }
    return {
      right: makeSide(-1),
      left: makeSide(1),
      start: shape.lineAt(startPlace),
      end: shape.lineAt(endPlace),
      startHalf: shape.halfAt(shape.placeAtLength(from)),
      endHalf: shape.halfAt(shape.placeAtLength(to)),
    }
  })
  sections.slice(1).forEach((section, index) => {
    const before = sections[index]!
    const isLeftTurn = cross(before.end.direction, section.start.direction) > 0
    const [inside, outside] = isLeftTurn
      ? (['left', 'right'] as const)
      : (['right', 'left'] as const)
    joinInside(before[inside], section[inside])
    joinOutside(before[outside], section[outside], section.start)
  })
  const first = sections[0]
  const last = sections.at(-1)
  if (stroke.cut === 'level' && first && last) {
    for (const side of ['left', 'right'] as const) {
      if (startShare > 0) cutLevel(first[side], first.start, false)
      if (endShare > 0) cutLevel(last[side], last.end, true)
    }
  }
  return sections
}
