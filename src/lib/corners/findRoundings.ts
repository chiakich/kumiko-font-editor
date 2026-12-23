import { distance, pointAt, type Point } from '@/lib/curves/bezier'
import type { Contour } from '@/lib/curves/contour'
import {
  curveOf,
  isCurved,
  meetLines,
  move,
  nextSegment,
  normalOf,
  previousSegment,
  RADIANS,
  readTangents,
  signedTurn,
  type Tangents,
} from '@/lib/corners/outline'

// A run of curves that lies on one circle and stands in for a corner, or for
// both corners of a stroke end where no point tells them apart.
export interface Rounding {
  first: number
  count: number
  corners: 1 | 2
  radius: number
  turn: number
  // Both corners of a stroke end are gone: it is a half circle.
  isHalfCircle: boolean
}

// The turn of each curve on one circle, in order.
interface Run {
  segments: number[]
  turns: number[]
  radius: number
}

const MIN_TURN = 20 * RADIANS
const MAX_TURN = 165 * RADIANS
const HALF_CIRCLE = 150 * RADIANS
const MAX_CIRCLE = 225 * RADIANS
const LEVEL = 2 * RADIANS
const LONGEST_RUN = 8
const MAX_OVAL = 1.5
const OVAL_SLANT = 25 * RADIANS
// A curve next to a corner is much flatter than the corner.
export const FLATTER = 0.5

export interface Outline {
  contour: Contour
  tangents: Array<Tangents | null>
}

export const readOutline = (contour: Contour): Outline => ({
  contour,
  tangents: contour.knots.map((_, knot) => readTangents(contour, knot)),
})

const tangentsOf = ({ contour, tangents }: Outline, segment: number) => {
  const [start, handle] = curveOf(contour, segment)
  const { knots } = contour
  const next = (segment + 1) % knots.length
  const before = curveOf(contour, segment).at(-2)!
  const fallback = (from: Point, to: Point) => {
    const length = distance(from, to)
    return length > 0
      ? { x: (to.x - from.x) / length, y: (to.y - from.y) / length }
      : null
  }
  return {
    start: tangents[segment]?.out ?? fallback(start!, handle!),
    end: tangents[next]?.into ?? fallback(before, knots[next]!),
  }
}

const turnOf = (outline: Outline, segment: number) => {
  if (!isCurved(outline.contour.segments[segment]!)) return 0
  const { start, end } = tangentsOf(outline, segment)
  return start && end ? signedTurn(start, end) : 0
}

const fitCircle = (
  outline: Outline,
  segments: number[],
  turns: number[]
): Run | null => {
  const { contour } = outline
  const start = curveOf(contour, segments[0]!)[0]!
  const end = curveOf(contour, segments.at(-1)!).at(-1)!
  const { start: into } = tangentsOf(outline, segments[0]!)
  const { end: out } = tangentsOf(outline, segments.at(-1)!)
  const turn = turns.reduce((sum, value) => sum + value, 0)
  const radius = distance(start, end) / 2 / Math.sin(Math.abs(turn) / 2)
  const side = Math.sign(turn)
  const one = move(start, normalOf(into!, side), radius)
  const other = move(end, normalOf(out!, side), radius)
  if (!(distance(one, other) <= Math.max(2.2, radius * 0.15))) return null
  const center = { x: (one.x + other.x) / 2, y: (one.y + other.y) / 2 }
  const isRound = segments.every((segment) => {
    const curve = curveOf(contour, segment)
    return [0, 0.25, 0.5, 0.75, 1].every(
      (t) =>
        Math.abs(distance(center, pointAt(curve, t)) - radius) <=
        Math.max(1.3, radius * 0.1)
    )
  })
  return isRound ? { segments, turns, radius } : null
}

const readOval = (outline: Outline, segment: number) => {
  const { contour } = outline
  const curve = curveOf(contour, segment)
  const { start: into, end: out } = tangentsOf(outline, segment)
  const [start, end] = [curve[0]!, curve.at(-1)!]
  const meet = meetLines(start, into!, end, out!)
  if (!meet || meet.ahead <= 0 || meet.back <= 0) return null
  const [short, long] = [meet.ahead, meet.back].toSorted((a, b) => a - b)
  const corner = move(start, into!, meet.ahead)
  const middle = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }
  const depth = distance(middle, pointAt(curve, 0.5)) / distance(middle, corner)
  return long! <= short! * MAX_OVAL && depth > 0.32 && depth < 0.6
    ? long!
    : null
}

// Some fonts have corners and stroke ends that are a little longer than round.
const fitOvals = (
  outline: Outline,
  segments: number[],
  turns: number[]
): Run | null => {
  const isUsual = segments.every(
    (segment, index) =>
      outline.contour.segments[segment]!.kind === 'cubic' &&
      Math.abs(Math.abs(turns[index]!) - Math.PI / 2) <= OVAL_SLANT
  )
  if (!isUsual || segments.length > 2) return null
  const radii = segments.flatMap((segment) => readOval(outline, segment) ?? [])
  const radius = Math.max(...radii)
  return radii.length === segments.length && Math.min(...radii) > radius * 0.8
    ? { segments, turns, radius }
    : null
}

// How far a segment bends where it touches a knot, as one over the radius.
export const bendAt = (contour: Contour, segment: number, isEnd: boolean) => {
  if (!isCurved(contour.segments[segment]!)) return 0
  const curve = curveOf(contour, segment)
  const [a, b, c] = isEnd ? curve.toReversed() : curve
  const first = { x: b!.x - a!.x, y: b!.y - a!.y }
  const second = { x: c!.x - b!.x, y: c!.y - b!.y }
  const length = Math.hypot(first.x, first.y)
  if (length === 0) return Infinity
  const degree = curve.length - 1
  return (
    (((degree - 1) / degree) *
      Math.abs(first.x * second.y - first.y * second.x)) /
    length ** 3
  )
}

const isLevel = ({ x, y }: Point) =>
  Math.min(Math.abs(x), Math.abs(y)) <= Math.sin(LEVEL)

// Where the first corner of a half circle ends and the second one begins.
const findDivision = (outline: Outline, run: Run, total: number) => {
  const isPossible = (turn: number, least: number) =>
    turn >= least * RADIANS && total - turn >= least * RADIANS
  const { contour, tangents } = outline
  let turn = 0
  const joints = run.segments.slice(1).map((knot, index) => {
    turn += Math.abs(run.turns[index]!)
    return { index: index + 1, turn, knot }
  })
  if (
    joints.length === 1 &&
    contour.segments[run.segments[0]!]!.kind === 'cubic'
  ) {
    return isPossible(joints[0]!.turn, 25) ? 1 : null
  }
  const offCenter = (joint: { turn: number }) =>
    Math.abs(joint.turn - total / 2)
  const nearest = joints
    .filter(
      (joint) =>
        (isPossible(joint.turn, 40) &&
          isLevel(tangents[joint.knot]?.out ?? { x: 1, y: 1 })) ||
        offCenter(joint) <= 6 * RADIANS
    )
    .sort((one, other) => offCenter(one) - offCenter(other))
  return nearest[0]?.index ?? null
}

const toRoundings = (outline: Outline, run: Run): Rounding[] => {
  const { segments, turns, radius } = run
  const total = Math.abs(turns.reduce((sum, turn) => sum + turn, 0))
  const make = (
    from: number,
    to: number,
    corners: 1 | 2,
    isHalfCircle: boolean
  ) => ({
    first: segments[from]!,
    count: to - from,
    corners,
    radius,
    turn: turns.slice(from, to).reduce((sum, turn) => sum + turn, 0),
    isHalfCircle,
  })
  const count = segments.length
  if (total < MIN_TURN) return []
  if (total < HALF_CIRCLE || count === 1) return [make(0, count, 1, false)]
  const division = findDivision(outline, run, total)
  return division === null
    ? [make(0, count, 2, true)]
    : [make(0, division, 1, true), make(division, count, 1, true)]
}

const listRuns = (outline: Outline) => {
  const { contour, tangents } = outline
  const allTurns = contour.segments.map((_, segment) =>
    turnOf(outline, segment)
  )
  const candidates = allTurns.flatMap((firstTurn, first) => {
    if (firstTurn === 0) return []
    const segments: number[] = []
    const turns: number[] = []
    let longest: Run | null = null
    let total = 0
    for (let segment = first; segments.length < LONGEST_RUN; ) {
      const turn = allTurns[segment]!
      total += Math.abs(turn)
      if (turn * firstTurn <= 0 || total > MAX_CIRCLE) break
      segments.push(segment)
      turns.push(turn)
      const [upToHere, bends] = [[...segments], [...turns]]
      longest =
        fitCircle(outline, upToHere, bends) ??
        fitOvals(outline, upToHere, bends) ??
        longest
      const next = nextSegment(contour, (segment + 1) % contour.knots.length)
      if (next === null || next === first || !tangents[next]?.isSmooth) break
      segment = next
    }
    return longest ?? []
  })
  const sizeOf = ({ turns }: Run) =>
    Math.abs(turns.reduce((sum, turn) => sum + turn, 0))
  const taken = new Map<number, Run>()
  const runs = candidates
    .sort((one, other) => sizeOf(other) - sizeOf(one))
    .filter((run) => {
      if (run.segments.some((segment) => taken.has(segment))) return false
      run.segments.forEach((segment) => taken.set(segment, run))
      return true
    })
  return { runs, taken }
}

export const listSegmentsOf = ({ segments }: Contour, rounding: Rounding) =>
  Array.from(
    { length: rounding.count },
    (_, step) => (rounding.first + step) % segments.length
  )

interface FindOptions {
  // Bigger arcs are part of the design, such as the bowl of a letter.
  maxRadius: number
  // Whether the user pointed at a segment, which then need not look like a
  // rounded corner in every way.
  isChosen?: (segment: number) => boolean
}

export const findRoundings = (
  outline: Outline,
  { maxRadius, isChosen }: FindOptions
): Rounding[] => {
  const { contour, tangents } = outline
  const { runs, taken } = listRuns(outline)
  const isCornerLike = ({ segments, radius }: Run) => {
    const isOpenTo = (knot: number, segment: number | null, isEnd: boolean) => {
      if (segment === null || !tangents[knot]?.isSmooth) return false
      const other = taken.get(segment)
      const ratio = other ? other.radius / radius : 1
      // More of the same circle makes it a dot or a bowl.
      return other
        ? ratio > 1.4 || ratio < 0.7 || other.turns[0]! * runTurn(segments) < 0
        : bendAt(contour, segment, isEnd) <= FLATTER / radius
    }
    const runTurn = (list: number[]) => turnOf(outline, list[0]!)
    const first = segments[0]!
    const end = (segments.at(-1)! + 1) % contour.knots.length
    return (
      isOpenTo(first, previousSegment(contour, first), true) &&
      isOpenTo(end, nextSegment(contour, end), false)
    )
  }
  const found = runs
    .filter(isCornerLike)
    .flatMap((run) => toRoundings(outline, run))
    .filter(({ radius }) => radius <= maxRadius)
  if (isChosen) {
    const known = new Set(
      found.flatMap((rounding) => listSegmentsOf(contour, rounding))
    )
    contour.segments.forEach((_, segment) => {
      if (known.has(segment) || !isChosen(segment)) return
      const turn = turnOf(outline, segment)
      const run =
        Math.abs(turn) >= MIN_TURN && Math.abs(turn) <= MAX_TURN
          ? fitCircle(outline, [segment], [turn])
          : null
      if (run) found.push(...toRoundings(outline, run))
    })
  }
  return found.sort((one, other) => one.first - other.first)
}

export const endKnotOf = ({ knots }: Contour, { first, count }: Rounding) =>
  (first + count) % knots.length
