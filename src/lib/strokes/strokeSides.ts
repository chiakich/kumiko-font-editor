// The two sides of a centre line, as points close to each other.

import type { StrokeNode } from '@/domain'
import {
  cross,
  directionOf,
  distance,
  dot,
  mix,
  pointAt,
  turnBetween,
  type Point,
} from '@/lib/curves/bezier'
import { joinShortLeg } from '@/lib/strokes/joinShortLeg'
import {
  along,
  crossPieces,
  findCrossing,
  intersectLines,
  leftOf,
  listArc,
  reverse,
  type Section,
  type Side,
  type SidePoint,
} from '@/lib/strokes/sides'
import type { Stroke } from '@/lib/strokes/stroke'
import {
  directionAt,
  isCornerAt,
  listSegments,
  weightAlong,
  type LineSegment,
} from '@/lib/strokes/strokeLine'

const STEPS = 20
const NUDGE = 1e-3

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
      u: place.segment + place.t,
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
      u: place.segment + place.t,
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
        turn.knot = axis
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
        points.at(-1)!.knot = 'joint'
      }
      return
    }
    points.push(point)
  })
  return markExtremes(points)
}

// Of the way that the centre line goes. With two weights, a tight bend can
// leave a dent that is no loop.
const MIN_ADVANCE = 0.3

// Where the curve is tighter than the stroke is thick, the inner side turns
// back on itself. The loop is cut off, which leaves a corner. A line that
// crosses itself farther along is meant to.
const cutLoops = (points: SidePoint[], reach: number, from = 0): Side[] => {
  const goesOn = (before: SidePoint, point: SidePoint) =>
    dot(directionOf(before, point) ?? point.direction, point.heading) >=
    MIN_ADVANCE
  const isBack = points.map(
    (point, index) => !goesOn(points[Math.max(0, index - 1)]!, point)
  )
  const back = isBack.indexOf(true, from)
  if (back < 0) return [{ points, isStraight: false }]
  const first = points[0]!
  if (
    isBack.filter(Boolean).length > points.length / 2 &&
    distance(first, points.at(-1)!) < reach / 2
  ) {
    // Nothing but a loop.
    const middle = { ...first, ...mix(first, points.at(-1)!, 0.5) }
    return [{ points: [middle, middle], isStraight: true }]
  }
  const isNear = (point: Point) => distance(point, points[back]!) < reach
  let start = back
  while (start > 0 && isNear(points[start - 1]!)) start -= 1
  let end = back
  while (end < points.length - 1 && isNear(points[end + 1]!)) end += 1
  for (let first = start; first < back; first += 1) {
    for (let second = end - 1; second > first + 1; second -= 1) {
      if (second < back - 1) break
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
  // A dent, or a loop that runs off the end.
  const before = points[Math.max(0, back - 1)]!
  const next = points.findIndex(
    (point, index) => index > back && !isBack[index] && goesOn(before, point)
  )
  const rest = next < 0 ? [] : points.slice(next)
  const kept = [...points.slice(0, back), ...rest]
  return kept.length > 1
    ? cutLoops(kept, reach, back + 1)
    : [{ points, isStraight: false }]
}

const cutWhereCrossing = (into: Side[], out: Side[]) => {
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
          return true
        }
      }
    }
  }
  return false
}

// With two weights, one side can end just before it reaches the other.
const cutLonger = (into: Side[], out: Side[]) => {
  const last = into.at(-1)!
  const first = out[0]!
  const end = last.points.at(-1)!
  const start = first.points[0]!
  const reach = 2 * distance(end, start)
  const longInto = into.with(-1, {
    ...last,
    points: [...last.points, { ...end, ...along(end, end.direction, reach) }],
  })
  const longOut = out.with(0, {
    ...first,
    points: [
      { ...start, ...along(start, start.direction, -reach) },
      ...first.points,
    ],
  })
  if (!cutWhereCrossing(longInto, longOut)) return false
  into.splice(0, into.length, ...longInto)
  out.splice(0, out.length, ...longOut)
  return true
}

const joinInside = (into: Side[], out: Side[]) =>
  cutWhereCrossing(into, out) || cutLonger(into, out)

// Less of a turn has no corner to speak of.
const MAX_GENTLE_TURN = 45

const joinHalfway = (into: Side[], out: Side[]) => {
  const last = into.at(-1)!.points
  const first = out[0]!.points
  const place = mix(last.at(-1)!, first[0]!, 0.5)
  last[last.length - 1] = { ...last.at(-1)!, ...place }
  first[0] = { ...first[0]!, ...place }
}

const MAX_MITRE = 3

const findMitre = (into: Side[], out: Side[], corner: Point) => {
  const from = into.at(-1)!.points.at(-1)!
  const to = out[0]!.points[0]!
  const place = intersectLines(from, from.direction, to, to.direction)
  const reach =
    MAX_MITRE * Math.max(distance(from, corner), distance(to, corner))
  return place &&
    place.first >= 0 &&
    place.second <= 0 &&
    distance(place.point, corner) <= reach
    ? place.point
    : null
}

const joinOutside = (into: Side[], out: Side[], mitre: Point) => {
  const extend = (side: Side, isAtEnd: boolean) => {
    const point = isAtEnd ? side.points.at(-1)! : side.points[0]!
    const tip = { ...point, ...mitre, knot: undefined }
    if (side.isStraight) {
      side.points[isAtEnd ? side.points.length - 1 : 0] = tip
      return
    }
    point.knot = 'joint'
    if (isAtEnd) side.points.push(tip)
    else side.points.unshift(tip)
  }
  extend(into.at(-1)!, true)
  extend(out[0]!, false)
}

// Too sharp for a point in some masters only. The others keep theirs, as an end
// that is cut off has two lines as well.
const joinApart = (into: Side[], out: Side[], mitre: Point | null) => {
  const from = into.at(-1)!.points.at(-1)!
  const to = out[0]!.points[0]!
  const tip = mitre ?? mix(from, to, 0.5)
  into.push({ points: [{ ...from }, { ...from, ...tip }], isStraight: true })
  out.unshift({ points: [{ ...to, ...tip }, { ...to }], isStraight: true })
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

interface Traced {
  section: Section
  shape: SectionShape
}

const traceStroke = (stroke: Stroke): Traced[] => {
  const groups = splitSections(stroke.line)
  const startShare = stroke.startWeight / 100
  const endShare = stroke.endWeight / 100
  const isRound = stroke.cut === 'round'
  return groups.map((segments, index): Traced => {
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
    const section = {
      right: makeSide(-1),
      left: makeSide(1),
      start: shape.lineAt(startPlace),
      end: shape.lineAt(endPlace),
      startHalf: shape.halfAt(shape.placeAtLength(from)),
      endHalf: shape.halfAt(shape.placeAtLength(to)),
    }
    return { section, shape }
  })
}

// Which section of each master begins at a corner. None does where the line of
// that master runs on without a turn, but another one has a corner.
type Joint = Array<number | null>

const listJoints = (
  masters: Traced[][],
  isOneLine: boolean
): Joint[] | null => {
  const starts = masters.map((traced) =>
    traced.map(({ shape }) => shape.segments[0]!.from)
  )
  const all = new Set(starts.flatMap((own) => own.slice(1)))
  const hasPlace = (traced: Traced[], corner: number) =>
    traced.some(({ shape }) =>
      shape.segments.some(({ from }) => from === corner)
    )
  if (
    isOneLine &&
    [...all].every((corner) =>
      masters.every((traced) => hasPlace(traced, corner))
    )
  ) {
    return [...all]
      .sort((one, other) => one - other)
      .map((corner) =>
        starts.map((own) => {
          const index = own.indexOf(corner)
          return index > 0 ? index : null
        })
      )
  }
  return masters.every(({ length }) => length === masters[0]!.length)
    ? masters[0]!.slice(1).map((_, index) => masters.map(() => index + 1))
    : null
}

const joinSections = (
  masters: Section[][],
  joints: Joint[],
  isRound: boolean,
  keepsPoints: boolean
) => {
  for (const joint of joints) {
    const corners = masters.flatMap((sections, master) => {
      const index = joint[master]
      if (typeof index !== 'number') return []
      const before = sections[index - 1]!
      const after = sections[index]!
      const [from, to] = [before.end.direction, after.start.direction]
      const [inside, outside] =
        cross(from, to) > 0
          ? (['left', 'right'] as const)
          : (['right', 'left'] as const)
      const isGentle = turnBetween(from, to) < MAX_GENTLE_TURN
      const isJoined = joinInside(before[inside], after[inside])
      if (!isJoined && isGentle) {
        joinHalfway(before[inside], after[inside])
      } else if (!isJoined) {
        joinShortLeg(sections, index - 1, inside, isRound)
      }
      const into = before[outside]
      const out = after[outside]
      const mitre = findMitre(into, out, after.start)
      return { into, out, outside, isGentle, mitre }
    })
    if (corners.every(({ mitre }) => mitre)) {
      corners.forEach(({ into, out, mitre }) => joinOutside(into, out, mitre!))
    } else if (
      keepsPoints &&
      corners.length === masters.length &&
      corners.some(({ mitre }) => mitre) &&
      corners.every(({ outside }) => outside === corners[0]!.outside)
    ) {
      corners.forEach(({ into, out, mitre }) => joinApart(into, out, mitre))
    } else if (corners.every(({ isGentle }) => isGentle)) {
      corners.forEach(({ into, out }) => joinHalfway(into, out))
    }
  }
}

const SAME_PLACE = 1e-4

const asPlace = (point: SidePoint): Side => ({
  points: [{ ...point }, { ...point }],
  isStraight: true,
})

const splitSides = (sides: Side[], joint: SidePoint): [Side[], Side[]] => {
  const isAfter = ({ u }: SidePoint) => u > joint.u + SAME_PLACE
  const at = sides.findIndex(({ points }) => isAfter(points.at(-1)!))
  if (at < 0) return [sides, [asPlace(sides.at(-1)!.points.at(-1)!)]]
  const { points, isStraight } = sides[at]!
  const next = points.findIndex(isAfter)
  const [from, to] = [points[next - 1], points[next]!]
  const isThere = from && from.u > joint.u - SAME_PLACE
  if (!from || (isThere && next === 1)) {
    return at > 0
      ? [sides.slice(0, at), sides.slice(at)]
      : [[asPlace(points[0]!)], sides]
  }
  const way = { x: to.x - from.x, y: to.y - from.y }
  const gone = { x: joint.x - from.x, y: joint.y - from.y }
  const share = dot(gone, way) / (dot(way, way) || 1)
  const place = isThere
    ? from
    : { ...from, ...mix(from, to, Math.min(1, Math.max(0, share))), u: joint.u }
  const before = points.slice(0, next)
  return [
    [
      ...sides.slice(0, at),
      { points: isThere ? before : [...before, place], isStraight },
    ],
    [
      { points: [{ ...place }, ...points.slice(next)], isStraight },
      ...sides.slice(at + 1),
    ],
  ]
}

// The same shape in two parts, for masters that have a corner there.
const splitSection = (
  { section, shape }: Traced,
  segment: number
): [Section, Section] => {
  const place = { segment, t: 0 }
  const [right, left] = [
    splitSides(section.right, shape.sidePointAt(place, -1)),
    splitSides(section.left, shape.sidePointAt(place, 1)),
  ]
  const fromHere = (sides: Side[]) =>
    sides.map((side) => ({
      ...side,
      points: side.points.map((point) => ({ ...point, u: point.u - segment })),
    }))
  const at = shape.lineAt(place)
  const half = shape.halfAt(place)
  return [
    { ...section, right: right[0], left: left[0], end: at, endHalf: half },
    {
      ...section,
      right: fromHere(right[1]),
      left: fromHere(left[1]),
      start: at,
      startHalf: half,
    },
  ]
}

const splitAtJoints = (traced: Traced[], corners: ReadonlySet<number>) =>
  traced.flatMap(({ section, shape }) =>
    shape.segments.reduceRight<Section[]>(
      ([first, ...rest], { from }, segment) =>
        segment > 0 && corners.has(from)
          ? [...splitSection({ section: first!, shape }, segment), ...rest]
          : [first!, ...rest],
      [section]
    )
  )

// Where a bend is too tight right before a round end, its inner side runs
// through the end.
const cutRound = (sides: Side[], end: SidePoint, isAtEnd: boolean) => {
  const inOrder = isAtEnd ? sides : sides.toReversed()
  const side = inOrder.findLast(({ isStraight }) => !isStraight)
  if (!side) return
  const points = isAtEnd ? side.points : side.points.toReversed()
  const last = inOrder.at(-1)!.points.at(isAtEnd ? -1 : 0)!
  const forward = isAtEnd ? end.direction : reverse(end.direction)
  const place = findCrossing(points, listArc(last, end, forward))
  if (!place || distance(place, last) < 1) return
  const { x, y } = place
  const kept = [
    ...points.slice(0, place.index + 1),
    { ...points[place.index + 1]!, x, y },
  ]
  side.points = isAtEnd ? kept : kept.toReversed()
  for (const loop of inOrder.slice(inOrder.indexOf(side) + 1)) {
    loop.points = loop.points.map((point) => ({ ...point, x, y }))
  }
}

const cutEnds = (stroke: Stroke, sections: Section[]) => {
  const first = sections[0]
  const last = sections.at(-1)
  if (stroke.cut === 'square' || !first || !last) return
  const cut = stroke.cut === 'level' ? cutLevel : cutRound
  for (const side of ['left', 'right'] as const) {
    if (stroke.startWeight > 0) cut(first[side], first.start, false)
    if (stroke.endWeight > 0) cut(last[side], last.end, true)
  }
}

// The same stroke in one or more masters. Null where the parts of their centre
// lines do not match.
export const traceSections = (
  strokes: Stroke[],
  keepsPoints = true
): Section[][] | null => {
  const traced = strokes.map(traceStroke)
  if (traced.some(({ length }) => length === 0)) return null
  const count = strokes[0]!.line.length
  const joints = listJoints(
    traced,
    strokes.every(({ line }) => line.length === count)
  )
  if (!joints) return null
  const masters = traced.map((parts) => parts.map(({ section }) => section))
  // By the parts between all joints, of which a section can have several.
  const owners = traced.map(() => 0)
  for (const joint of [null, ...joints]) {
    joint?.forEach((index, master) => {
      if (index !== null) owners[master] = index
    })
    for (const side of ['left', 'right'] as const) {
      const sides = masters.map(
        (sections, master) => sections[owners[master]!]![side]
      )
      if (sides.every(([first]) => first!.isStraight)) continue
      sides.flat().forEach((item) => {
        // A loop that was cut away is no more than a place.
        item.isStraight &&= distance(item.points[0]!, item.points[1]!) === 0
      })
    }
  }
  masters.forEach((sections, index) => cutEnds(strokes[index]!, sections))
  joinSections(masters, joints, strokes[0]!.cut === 'round', keepsPoints)
  if (joints.every((joint) => !joint.includes(null))) return masters
  const corners = new Set(
    joints.map((joint) => {
      const master = joint.findIndex((index) => index !== null)
      return traced[master]![joint[master]!]!.shape.segments[0]!.from
    })
  )
  return traced.map((parts) => splitAtJoints(parts, corners))
}
