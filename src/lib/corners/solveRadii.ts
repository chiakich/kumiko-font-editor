import { distance, type Curve } from '@/lib/curves/bezier'
import { nextKnot, type Contour } from '@/lib/curves/contour'
import { meetCurves } from '@/lib/corners/curveMeet'
import {
  curveOf,
  lengthOf,
  previousSegment,
  RADIANS,
  readTangents,
  signedTurn,
} from '@/lib/corners/outline'

export interface Fillet {
  radius: number
  // Where the arc leaves the edge before and joins the edge after the corner,
  // as a share of that edge.
  before: number
  after: number
}

// Shorter pieces between two roundings are not worth a point.
export const SHORTEST = 3
const NARROWER = 1e-7
const STEP = 12
const HALVINGS = 26
// A stroke end that is a little wider than two radii becomes a half circle.
const STRETCH = 1.1
const NEARLY = 0.12
const END_SLANT = 50 * RADIANS
const LEAST_ALIKE = 2

interface Corner {
  knot: number
  before: number
  after: number
  turn: number
  one: Curve
  other: Curve
  isStraight: boolean
  lengths: [number, number]
  // Circles found so far, from which the next one is quick to find.
  known: Fillet[]
}

const readCorner = (contour: Contour, knot: number): Corner => {
  const before = previousSegment(contour, knot)!
  const tangents = readTangents(contour, knot)!
  return {
    knot,
    before,
    after: knot,
    turn: signedTurn(tangents.into, tangents.out),
    one: curveOf(contour, before),
    other: curveOf(contour, knot),
    isStraight:
      contour.segments[before]!.kind === 'line' &&
      contour.segments[knot]!.kind === 'line',
    lengths: [lengthOf(contour, before), lengthOf(contour, knot)],
    known: [{ radius: 0, before: 1, after: 0 }],
  }
}

const fitCircle = (corner: Corner, radius: number): Fillet | null => {
  const { one, other, turn, lengths, isStraight, known } = corner
  const reach = radius * Math.tan(Math.abs(turn) / 2)
  if (isStraight || radius === 0) {
    return {
      radius,
      before: 1 - reach / lengths[0],
      after: reach / lengths[1],
    }
  }
  const speedOf = (from: number, curve: Curve) =>
    Math.max(1, distance(curve[from]!, curve[from + 1]!) * (curve.length - 1))
  let nearest = known[0]!
  for (const fillet of known) {
    if (fillet.radius <= radius && fillet.radius > nearest.radius) {
      nearest = fillet
    }
  }
  if (nearest.radius === radius) return nearest
  // In steps, so that it is the circle in this corner and not one elsewhere.
  const steps = Math.ceil((radius - nearest.radius) / STEP)
  const increase = (radius - nearest.radius) / steps
  let last = nearest
  for (let step = 1; step <= steps; step += 1) {
    const next = nearest.radius + increase * step
    const share = increase * Math.tan(Math.abs(turn) / 2)
    const found = meetCurves(one, other, Math.sign(turn) * next, {
      first: last.before - share / speedOf(one.length - 2, one),
      second: last.after + share / speedOf(0, other),
    })
    if (!found || found.first > 1.001 || found.second < -0.001) return null
    last = { radius: next, before: found.first, after: found.second }
    known.push(last)
  }
  return last
}

export interface Solution {
  // By corner; null where no circle fits.
  fillets: Array<Fillet | null>
  // Edges that are gone, as the roundings at both ends meet.
  met: Set<number>
  // Edges left too short to keep.
  short: Set<number>
}

export interface SolveOptions {
  knots: number[]
  radii: number[]
  // Edges that must keep a piece, as they do in another master.
  open: Set<number>
  // Points that an arc may end at, as the outline goes on smoothly.
  smooth: Set<number>
}

export const solveRadii = (
  contour: Contour,
  { knots, radii, open, smooth }: SolveOptions
): Solution => {
  const corners = knots.map((knot) => readCorner(contour, knot))
  const limits = corners.map((corner, index) => {
    // No arc is longer than both of the edges.
    const wanted = Math.min(
      radii[index]!,
      (2 * Math.max(...corner.lengths)) / Math.tan(Math.abs(corner.turn) / 2)
    )
    if (fitCircle(corner, wanted)) return wanted
    let [low, high] = [0, wanted]
    for (let step = 0; step < 12; step += 1) {
      const middle = (low + high) / 2
      if (fitCircle(corner, middle)) low = middle
      else high = middle
    }
    return low
  })
  const edges = contour.segments.flatMap((_, segment) => {
    const start = corners.findIndex(({ after }) => after === segment)
    const end = corners.findIndex(({ before }) => before === segment)
    if (start < 0 && end < 0) return []
    const far = nextKnot(contour, segment)
    const loose = start < 0 ? contour.knots[segment]! : end < 0 ? far : null
    const isOpen =
      open.has(segment) ||
      (loose !== null && !smooth.has(contour.knots.indexOf(loose)))
    return { segment, start, end, isOpen, length: lengthOf(contour, segment) }
  })
  type Edge = (typeof edges)[number]
  const fitted = [...limits]
  const frozen = new Set<number>()
  const leftOf = (
    { start, end, length }: Edge,
    readRadius: (corner: number) => number
  ) => {
    const from =
      start < 0 ? 0 : fitCircle(corners[start]!, readRadius(start))?.after
    const to = end < 0 ? 1 : fitCircle(corners[end]!, readRadius(end))?.before
    return from === undefined || to === undefined
      ? -Infinity
      : (to - from) * length
  }
  const needOf = ({ isOpen, length }: Edge) =>
    isOpen ? Math.min(SHORTEST, length) : 0

  for (const edge of edges) {
    const { start, end, isOpen, length } = edge
    if (isOpen || start < 0 || end < 0 || fitted[start] !== fitted[end])
      continue
    const wanted = fitted[start]!
    const left = leftOf(edge, () => wanted)
    if (left <= 0 || left > Math.max(SHORTEST, length * NEARLY)) continue
    const stretched = (wanted * length) / (length - left)
    if (stretched <= wanted * STRETCH) {
      fitted[start] = fitted[end] = stretched
    }
  }

  // The radius at which the arcs on an edge just fit; null if they do anyway.
  const readLevel = (edge: Edge) => {
    const free = [edge.start, edge.end].filter(
      (corner) => corner >= 0 && !frozen.has(corner)
    )
    if (free.length === 0) return null
    const need = needOf(edge)
    const isFitting = (level: number) =>
      leftOf(edge, (corner) =>
        frozen.has(corner) ? fitted[corner]! : Math.min(fitted[corner]!, level)
      ) >=
      need - NARROWER
    if (isFitting(Infinity)) return null
    let [low, high] = [0, Math.max(...free.map((corner) => fitted[corner]!))]
    for (let step = 0; step < HALVINGS; step += 1) {
      const middle = (low + high) / 2
      if (isFitting(middle)) low = middle
      else high = middle
    }
    return low
  }
  const levels = new Map(edges.map((edge) => [edge, readLevel(edge)]))
  const met = new Set<number>()
  for (;;) {
    let tightest: { edge: Edge; level: number } | null = null
    for (const [edge, level] of levels) {
      if (level !== null && (!tightest || level < tightest.level)) {
        tightest = { edge, level }
      }
    }
    if (!tightest) break
    const { edge, level } = tightest
    const ends = [edge.start, edge.end].filter((corner) => corner >= 0)
    for (const corner of ends) {
      if (frozen.has(corner)) continue
      fitted[corner] = Math.min(fitted[corner]!, level)
      frozen.add(corner)
    }
    for (const near of edges) {
      if (ends.includes(near.start) || ends.includes(near.end)) {
        levels.set(near, readLevel(near))
      }
    }
  }
  // Both corners of a stroke end look alike, even if one has less room.
  for (const { start, end, length } of edges) {
    if (start < 0 || end < 0) continue
    const [one, other] = [corners[start]!.turn, corners[end]!.turn]
    const isStrokeEnd =
      one * other > 0 &&
      Math.abs(Math.abs(one + other) - Math.PI) <= END_SLANT &&
      length <= 2.5 * Math.max(radii[start]!, radii[end]!)
    const least = Math.min(fitted[start]!, fitted[end]!)
    if (isStrokeEnd && least >= LEAST_ALIKE) {
      fitted[start] = fitted[end] = least
    }
  }
  const short = new Set<number>()
  for (const edge of edges) {
    const left = leftOf(edge, (corner) => fitted[corner]!)
    if (edge.isOpen) continue
    if (left < 0.01) met.add(edge.segment)
    else if (left < SHORTEST) short.add(edge.segment)
  }
  return {
    fillets: corners.map((corner, index) => fitCircle(corner, fitted[index]!)),
    met,
    short,
  }
}
