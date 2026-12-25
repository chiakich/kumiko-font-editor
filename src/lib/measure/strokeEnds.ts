import { distance, dot, mix, subtract, type Point } from '@/lib/curves/bezier'
import {
  crossInk,
  listEdges,
  move,
  placeOn,
  type Ink,
  type InkEdge,
} from '@/lib/measure/ink'

export type StrokeEnd = 'flat' | 'round' | 'other'

// Measured with installed fonts, see docs/live-strokes.md.
// Sine of how far from level or upright a stroke may be.
const SLANT = Math.sin((2 * Math.PI) / 180)
const MIN_SIDE = 0.04
// In thicknesses of the stroke. How long its side is at least, and how far its
// end is from where that side ends.
const MIN_LENGTH = 0.8
const REACH = { least: 0.8, most: 1.2 }
// Where a side is looked at: another stroke may cross it in the middle.
const PLACES = [0.5, 0.25, 0.75]
// Close to its end a stroke that runs into another one, or that has a serif, is
// wider.
const NEAR_END = 0.3
const MOST_WIDENING = 1.3

// How much earlier the sides of a stroke end than its middle.
interface Setback {
  // The same on both sides, close to the edge and further in.
  outer: number
  inner: number
  // By how much the two sides differ.
  skew: number
}

const OUTER = 0.9
const INNER = 0.6
const MOST_SKEW = 0.06
const MOST_FLAT = 0.03
// A half circle has 0.28 and 0.1.
const ROUND = { outer: [0.15, 0.35], inner: [0.03, 0.13] } as const

const MIN_ENDS = 12
const MIN_SHARE = { round: 0.7, flat: 0.6 }

const inkAt = (ink: Ink, base: Point, way: Point) =>
  crossInk(ink, base, way).find((piece) => {
    const place = placeOn(piece, base)
    return place >= 0 && place <= piece.size
  }) ?? null

const readSetback = (
  ink: Ink,
  tip: Point,
  way: Point,
  size: number
): Setback | null => {
  const across = { x: -way.y, y: way.x }
  const back = move(tip, way, -size)
  const read = (share: number) => {
    const line = inkAt(ink, move(back, across, (share * size) / 2), way)
    return line ? dot(subtract(tip, line.end), way) / size : NaN
  }
  const [left, right] = [read(OUTER), read(-OUTER)]
  const [innerLeft, innerRight] = [read(INNER), read(-INNER)]
  const setback = {
    outer: (left + right) / 2,
    inner: (innerLeft + innerRight) / 2,
    skew: Math.max(
      Math.abs(left - right) / 2,
      Math.abs(innerLeft - innerRight) / 2
    ),
  }
  return Number.isNaN(setback.outer + setback.inner) ? null : setback
}

const isWithin = (value: number, [least, most]: readonly [number, number]) =>
  value > least && value < most

const nameEnd = ({ outer, inner, skew }: Setback): StrokeEnd => {
  if (skew > MOST_SKEW) return 'other'
  if (Math.abs(outer) < MOST_FLAT) return 'flat'
  return isWithin(outer, ROUND.outer) && isWithin(inner, ROUND.inner)
    ? 'round'
    : 'other'
}

const isSideOf = (edge: InkEdge, unitsPerEm: number) =>
  edge.length >= unitsPerEm * MIN_SIDE &&
  Math.min(Math.abs(edge.along.x), Math.abs(edge.along.y)) <= SLANT

const findChord = (ink: Ink, edge: InkEdge, across: Point) => {
  for (const place of PLACES) {
    const chord = crossInk(ink, mix(edge.from, edge.to, place), across).find(
      ({ startEdge, endEdge }) => startEdge === edge || endEdge === edge
    )
    if (chord) return chord
  }
  return null
}

// Of the level and upright strokes of a character. Those that end at another
// stroke, or in a serif, are left out.
export const listStrokeEnds = (ink: Ink, unitsPerEm: number): StrokeEnd[] => {
  const seen: Array<{ tip: Point; size: number }> = []
  const ends: StrokeEnd[] = []
  for (const edge of listEdges(ink)) {
    if (!isSideOf(edge, unitsPerEm)) continue
    const { along, from, to, length } = edge
    const across = { x: -along.y, y: along.x }
    const chord = findChord(ink, edge, across)
    if (!chord || length < chord.size * MIN_LENGTH) continue
    const { size } = chord
    const center = mix(chord.start, chord.end, 0.5)
    for (const [way, corner] of [
      [along, to],
      [{ x: -along.x, y: -along.y }, from],
    ] as const) {
      const tip = inkAt(ink, center, way)?.end
      const reach = tip ? distance(center, tip) : 0
      if (
        !tip ||
        reach < size * REACH.least ||
        reach > dot(subtract(corner, center), way) + size * REACH.most ||
        // Both sides of a stroke lead to it.
        seen.some((other) => distance(other.tip, tip) < other.size / 2)
      ) {
        continue
      }
      const near = inkAt(ink, move(tip, way, -size * NEAR_END), across)
      if (!near || near.size > size * MOST_WIDENING) continue
      seen.push({ tip, size })
      const setback = readSetback(ink, tip, way, size)
      if (setback) ends.push(nameEnd(setback))
    }
  }
  return ends
}

// Null where the ends are too few or not alike, as in Ming and Kai faces.
export const findUsualEnd = (
  ends: StrokeEnd[]
): Exclude<StrokeEnd, 'other'> | null => {
  if (ends.length < MIN_ENDS) return null
  const isUsual = (kind: 'flat' | 'round') =>
    ends.filter((end) => end === kind).length >= ends.length * MIN_SHARE[kind]
  if (isUsual('round')) return 'round'
  return isUsual('flat') ? 'flat' : null
}
