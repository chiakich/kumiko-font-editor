import type { OnCurvePathNode } from '@/domain'
import { generateId } from '@/domain/glyphGeometry'
import {
  distance,
  endDirection,
  roundHandle,
  roundPoint,
  splitAt,
  startDirection,
  type Curve,
  type Point,
} from '@/lib/curves/bezier'
import {
  moveHandle,
  nextKnot,
  type Contour,
  type Segment,
} from '@/lib/curves/contour'
import { listCrossedKnots } from '@/lib/corners/crossings'
import { meetCurves } from '@/lib/corners/curveMeet'
import { readAxis, readFarthest, readOwnRadius } from '@/lib/corners/findCaps'
import {
  endKnotOf,
  listSegmentsOf,
  readOutline,
} from '@/lib/corners/findRoundings'
import {
  bendAt,
  curveOf,
  FLATTER,
  meetLines,
  move,
  nextSegment,
  normalOf,
  previousSegment,
  type Outline,
  type Rounding,
} from '@/lib/corners/outline'

const LINE: Segment = { kind: 'line', handles: [], isChanged: true }
// A line this short is turned a lot by rounding its ends.
const TRUSTED_LENGTH = 8
const STRETCH = 1.5
const SLACK = 3
const CAP_REACH = 2.4
// Closer than this, two points are one.
const APART = 1.5

export interface Range {
  from: number
  to: number
}

// The part of a curve, or more than it, with whole units.
export const takeRange = (
  segment: Segment,
  curve: Curve,
  { from, to }: Range,
  start: Point,
  end: Point
): Segment => {
  if (segment.kind === 'line' || (from === 0 && to === 1)) return segment
  const upTo = to === 1 ? curve : splitAt(curve, to)[0]
  const part = from === 0 ? upTo : splitAt(upTo, from / to)[1]
  const out = startDirection(part)
  const into = endDirection(part)
  const handles = part.slice(1, -1)
  return {
    ...segment,
    isChanged: true,
    handles: handles.map((handle, index) =>
      moveHandle(
        segment.handles[index],
        roundHandle(handle, [
          ...(index === 0 && out ? [{ point: start, direction: out }] : []),
          ...(index === handles.length - 1 && into
            ? [{ point: end, direction: into }]
            : []),
        ])
      )
    ),
  }
}

interface Side {
  // 'shared' with the next rounding, 'along' the neighbor, or 'kept' as a point
  // of its own, with a line from there to the corner.
  mode: 'shared' | 'along' | 'kept'
  point: Point
  direction: Point
  curve: { segment: number; points: Curve } | null
}

const readSide = (
  { contour, tangents }: Outline,
  knot: number,
  isStart: boolean,
  shared: Set<number>,
  radius: number
): (Side & { key: string }) | null => {
  const point = contour.knots[knot]!
  const here = tangents[knot]
  const key = `${isStart ? 'start' : 'end'}:${knot}`
  const segment = isStart
    ? previousSegment(contour, knot)
    : nextSegment(contour, knot)
  const own = isStart
    ? nextSegment(contour, knot)
    : previousSegment(contour, knot)
  const curve = curveOf(contour, own!)
  const back = isStart ? null : endDirection(curve)
  const direction = here
    ? isStart
      ? here.out
      : here.into
    : isStart
      ? startDirection(curve)
      : back && { x: -back.x, y: -back.y }
  if (!direction) return null
  const side = { key, point, direction, curve: null }
  if (shared.has(knot)) return { ...side, mode: 'shared' }
  const { kind } = contour.segments[segment ?? 0]!
  if (
    segment === null ||
    !here?.isSmooth ||
    kind === 'other' ||
    // Such as the other half of a stroke end that stays round.
    bendAt(contour, segment, isStart) > FLATTER / radius
  ) {
    return { ...side, mode: 'kept' }
  }
  if (kind !== 'line') {
    return {
      ...side,
      mode: 'along',
      curve: { segment, points: curveOf(contour, segment) },
    }
  }
  const far = isStart ? contour.knots[segment]! : nextKnot(contour, segment)
  const length = distance(far, point)
  return {
    ...side,
    mode: 'along',
    direction:
      length < TRUSTED_LENGTH
        ? direction
        : isStart
          ? { x: (point.x - far.x) / length, y: (point.y - far.y) / length }
          : { x: (far.x - point.x) / length, y: (far.y - point.y) / length },
  }
}

interface Restored {
  corners: Point[]
  start: Side
  end: Side
  startAt: number
  endAt: number
}

type Attempt =
  | { restored: Restored }
  // What to do without for the next attempt.
  | { keep: string[] }
  | { drop: true }

const restoreOne = (
  outline: Outline,
  rounding: Rounding,
  shared: Set<number>,
  kept: Set<string>
): Attempt => {
  const { contour } = outline
  const endKnot = endKnotOf(contour, rounding)
  const radius = readOwnRadius(contour, rounding)
  const start = readSide(outline, rounding.first, true, shared, radius)
  const end = readSide(outline, endKnot, false, shared, radius)
  if (!start || !end) return { drop: true }
  // Every master needs the same points, so one that keeps a point makes all
  // keep it.
  const keep = [start, end].flatMap(({ mode, key }) =>
    mode === 'kept' && !kept.has(key) ? key : []
  )
  if (keep.length > 0) return { keep }
  for (const side of [start, end]) {
    if (kept.has(side.key)) {
      side.mode = 'kept'
      side.curve = null
    }
  }
  const curveKeys = [start, end].flatMap(({ curve, key }) => (curve ? key : []))
  const reach =
    rounding.corners === 2
      ? radius * CAP_REACH
      : radius * Math.tan(Math.abs(rounding.turn) / 2) * STRETCH + SLACK
  const isPossible = (length: number) => length > 0 && length < reach
  const cross = (one: Pick<Side, 'point' | 'direction'>, other: typeof one) => {
    const meet = meetLines(
      one.point,
      one.direction,
      other.point,
      other.direction
    )
    return meet && isPossible(meet.ahead) && isPossible(meet.back)
      ? { ...meet, corner: move(one.point, one.direction, meet.ahead) }
      : null
  }
  const plain = { start, end, startAt: 1, endAt: 0 }
  if (rounding.corners === 2) {
    const axis = readAxis(start.direction, end.direction)
    if (!axis) return { drop: true }
    const side = Math.sign(rounding.turn)
    const middle = {
      point: readFarthest(contour, listSegmentsOf(contour, rounding), axis),
      direction: normalOf(axis, side),
    }
    const [one, other] = [cross(start, middle), cross(middle, end)]
    if (!one || !other) return { drop: true }
    return curveKeys.length > 0
      ? { keep: curveKeys }
      : {
          restored: {
            ...plain,
            corners: [one, other].map(({ corner }) => roundPoint(corner)),
          },
        }
  }
  const meet = cross(start, end)
  if (!meet) return { drop: true }
  if (!start.curve && !end.curve) {
    return { restored: { ...plain, corners: [roundPoint(meet.corner)] } }
  }
  const asLine = ({ point, direction }: Side, length: number): Curve =>
    length > 0
      ? [move(point, direction, -length), point]
      : [point, move(point, direction, -length)]
  const one = start.curve?.points ?? asLine(start, meet.ahead)
  const other = end.curve?.points ?? asLine(end, -meet.back)
  const speed = (from: Point, to: Point, curve: Curve) =>
    Math.max(1e-6, distance(from, to) * (curve.length - 1))
  const found = meetCurves(one, other, 0, {
    first: 1 + meet.ahead / speed(one.at(-2)!, one.at(-1)!, one),
    second: -meet.back / speed(other[0]!, other[1]!, other),
  })
  const corner =
    found && found.first >= 1 && found.second <= 0
      ? splitAt(one, found.first)[0].at(-1)!
      : null
  if (
    !corner ||
    distance(corner, meet.corner) > Math.max(meet.ahead, meet.back)
  ) {
    return { keep: curveKeys }
  }
  return {
    restored: {
      start,
      end,
      startAt: start.curve ? found!.first : 1,
      endAt: end.curve ? found!.second : 0,
      corners: [roundPoint(corner)],
    },
  }
}

const rebuild = (
  { contour }: Outline,
  roundings: Rounding[],
  restored: Restored[]
) => {
  const { path, knots, segments } = contour
  const count = segments.length
  const ranges = segments.map((): Range => ({ from: 0, to: 1 }))
  const ends = new Map<number, Point>()
  const starts = new Map<number, Point>()
  const startsAt = new Map(
    roundings.map((rounding, index) => [rounding.first, index])
  )
  roundings.forEach((_, index) => {
    const { start, end, startAt, endAt, corners } = restored[index]!
    if (start.curve) {
      ranges[start.curve.segment]!.to = startAt
      ends.set(start.curve.segment, corners[0]!)
    }
    if (end.curve) {
      ranges[end.curve.segment]!.from = endAt
      starts.set(end.curve.segment, corners.at(-1)!)
    }
  })
  const plainSegment = (index: number) => {
    const curve = curveOf(contour, index)
    return takeRange(
      segments[index]!,
      curve,
      ranges[index]!,
      starts.get(index) ?? curve[0]!,
      ends.get(index) ?? curve.at(-1)!
    )
  }
  const newKnots: OnCurvePathNode[] = []
  const newSegments: Segment[] = []
  const cornerIds: string[][] = []
  const push = (knot: OnCurvePathNode, segment: Segment) => {
    newKnots.push(knot)
    newSegments.push(segment)
  }
  // Where the first point of the path goes, its corner comes first.
  const base =
    roundings.find(
      ({ first, count: size }, index) =>
        first + size > count ||
        (first + size === count &&
          first > 0 &&
          path.closed &&
          restored[index]!.end.mode === 'along')
    )?.first ?? 0
  let step = 0
  while (step < count) {
    const index = (base + step) % count
    const at = startsAt.get(index)
    if (at === undefined) {
      push(knots[index]!, plainSegment(index))
      step += 1
      continue
    }
    const { start, end, corners } = restored[at]!
    const old = knots[index]!
    if (start.mode === 'kept') push(old, LINE)
    const made = corners.map(
      (corner, position): OnCurvePathNode =>
        start.mode !== 'kept' && position === 0
          ? { ...old, ...corner, smooth: false }
          : {
              id: generateId('node'),
              kind: 'oncurve',
              ...corner,
              segmentType: 'line',
              smooth: false,
            }
    )
    cornerIds[at] = made.map(({ id }) => id)
    step += roundings[at]!.count
    const last = made.pop()!
    made.forEach((knot) => push(knot, LINE))
    if (end.mode === 'along' && step < count) {
      push(last, plainSegment((base + step) % count))
      step += 1
    } else {
      push(last, LINE)
    }
  }
  if (!path.closed) newKnots.push(knots.at(-1)!)
  return {
    contour: { path, knots: newKnots, segments: newSegments },
    cornerIds,
  }
}

const hasTwin = ({ knots, path }: Contour, id: string) => {
  const at = knots.findIndex((knot) => knot.id === id)
  return [at - 1, at + 1].some((index) => {
    const near = path.closed ? knots.at(index % knots.length) : knots[index]
    return near && near.id !== id && distance(near, knots[at]!) < APART
  })
}

export interface RestoredContours {
  contours: Contour[]
  // For each rounding, the corners in its place, or null if it stays.
  corners: Array<string[] | null>
}

// Takes the same contour of every master, and the roundings of the first.
export const restoreCorners = (
  contours: Contour[],
  roundings: Rounding[]
): RestoredContours => {
  const outlines = contours.map(readOutline)
  const dropped = new Set<Rounding>()
  const kept = new Set<string>()
  // One corner of a stroke end without the other would be a spike.
  const dropOtherHalf = (active: Rounding[]) =>
    active.forEach((rounding, index) => {
      const next = active[(index + 1) % active.length]!
      if (
        rounding !== next &&
        rounding.isHalfCircle &&
        next.isHalfCircle &&
        endKnotOf(contours[0]!, rounding) === next.first &&
        dropped.has(rounding) !== dropped.has(next)
      ) {
        dropped.add(rounding).add(next)
      }
    })
  for (;;) {
    const active = roundings.filter((rounding) => !dropped.has(rounding))
    if (active.length === 0) {
      return { contours, corners: roundings.map(() => null) }
    }
    const starts = new Set(active.map(({ first }) => first))
    const shared = new Set(
      active
        .map((rounding) => endKnotOf(contours[0]!, rounding))
        .filter((knot) => starts.has(knot))
    )
    const before = dropped.size + kept.size
    const layers = outlines.map((outline) =>
      active.map((rounding) => {
        const attempt = restoreOne(outline, rounding, shared, kept)
        if ('drop' in attempt) dropped.add(rounding)
        if ('keep' in attempt) attempt.keep.forEach((key) => kept.add(key))
        return attempt
      })
    )
    dropOtherHalf(active)
    if (dropped.size + kept.size > before) continue
    const results = outlines.map((outline, layer) =>
      rebuild(
        outline,
        active,
        layers[layer]!.flatMap((attempt) =>
          'restored' in attempt ? attempt.restored : []
        )
      )
    )
    const crossed = results.map(({ contour }, layer) =>
      listCrossedKnots(contours[layer]!, contour)
    )
    active.forEach((rounding, index) => {
      const isWrong = results.some(({ contour, cornerIds }, layer) =>
        cornerIds[index]!.some(
          (id) => crossed[layer]!.has(id) || hasTwin(contour, id)
        )
      )
      if (isWrong) dropped.add(rounding)
    })
    dropOtherHalf(active)
    if (dropped.size + kept.size > before) continue
    return {
      contours: results.map(({ contour }) => contour),
      corners: roundings.map((rounding) => {
        const index = active.indexOf(rounding)
        return index < 0 ? null : results[0]!.cornerIds[index]!
      }),
    }
  }
}
