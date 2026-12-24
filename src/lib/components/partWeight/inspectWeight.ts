import {
  areasOf,
  findCrossings,
  hasNewCrossing,
  measureSpans,
} from '@/lib/components/partScaling/checks'
import {
  type Edge,
  type Point,
  type Span,
  faceNormal,
  placeAnchor,
} from '@/lib/components/partScaling/outline'
import { blendByDirection } from '@/lib/components/partScaling/stems'
import {
  type Contacts,
  compareContacts,
} from '@/lib/components/partWeight/contacts'
import {
  type Reading,
  sideLengthOf,
} from '@/lib/components/partWeight/readWeight'
import {
  dot,
  lengthOf,
  minus,
  turnTo,
} from '@/lib/components/partWeight/vectors'

// Strokes that come too close or apart are only told of, as that can be what is
// wanted.
export type WeightIssue =
  | 'noRoom'
  | 'uneven'
  | 'distorted'
  | 'tooLarge'
  | 'tight'
  | 'loose'

const WARNINGS: ReadonlySet<WeightIssue> = new Set(['tight', 'loose'])

export const isRefused = (issue: WeightIssue | null) =>
  issue !== null && !WARNINGS.has(issue)

// A stroke that fills this much of its box next to nothing has no room there.
const MAX_STEM_SHARE = { alone: 0.35, spaced: 0.8 }
const ACROSS = 0.5

// Strokes get their room from the gaps between them. A short stroke on its own
// has none and grows out of its box instead.
export const findRoom = ({ outline, gapSpans, weight }: Reading) => {
  const { xMin, xMax, yMin, yMax } = outline.bounds
  const isOneWay = !(weight.has.x && weight.has.y)
  const hasRoom = (axis: 'x' | 'y', size: number) =>
    (!isOneWay && weight[axis] <= size * MAX_STEM_SHARE.alone) ||
    (weight[axis] <= size * MAX_STEM_SHARE.spaced &&
      sideLengthOf(
        gapSpans.filter(({ edge }) => Math.abs(edge.normal[axis]) >= ACROSS)
      ) > weight[axis])
  return { x: hasRoom('x', xMax - xMin), y: hasRoom('y', yMax - yMin) }
}

export type Room = ReturnType<typeof findRoom>

export const placeEdges = (edges: Edge[], positions: Point[]) =>
  edges.map(({ path, segment, from, to }) => ({
    path,
    segment,
    from: placeAnchor(from, positions),
    to: placeAnchor(to, positions),
  }))

type PlacedEdges = ReturnType<typeof placeEdges>

export const rangeOf = (placed: PlacedEdges, axis: 'x' | 'y') => {
  let [low, high] = [Infinity, -Infinity]
  for (const { to } of placed) {
    low = Math.min(low, to[axis])
    high = Math.max(high, to[axis])
  }
  return { low, high }
}

export const openingOf = ({ edge, start, end }: Span, positions: Point[]) => {
  const along = faceNormal(edge, positions)
  const from = placeAnchor(start, positions)
  const to = placeAnchor(end, positions)
  return (to.x - from.x) * along.x + (to.y - from.y) * along.y
}

// How much of the smaller of a counter and half a stroke has to stay open.
const TIGHT = 0.35
const FILLED = 0.1

// The length of the sides of counters that may close, for each stem width.
const MAX_FILLED = 2

// Strokes this close, for each stem width, nearly touch already.
const SLIVER = 0.35

// How far strokes may start to overlap, for each stem width.
const MAX_OVERLAP = 0.15
const MAX_UNEVEN_SHARE = 0.15

const VARIES = { by: 0.25, share: 0.3 }

// Why strokes do not get the weight they should.
export const explainMiss = (
  { stemSpans, weight }: Reading,
  factor: Point
): WeightIssue => {
  const varying = stemSpans.filter(({ edge, size }) => {
    const usual = blendByDirection(edge.normal, weight.x, weight.y)
    return Math.abs(size / usual - 1) > VARIES.by
  })
  if (sideLengthOf(varying) > sideLengthOf(stemSpans) * VARIES.share) {
    return 'uneven'
  }
  return factor.x > 1 || factor.y > 1 ? 'noRoom' : 'distorted'
}

// How much of a joint may be left without a word.
const NARROW = 0.4

// Next to the square of a stroke's width. A few units come from corners that
// were not quite closed.
const TURNED = { usual: 0.02, most: 0.1 }

const MAX_TILT = Math.cos((6 * Math.PI) / 180)
const SPIKE = 120
const MIN_SPIKE_SIDE = 0.9
// Sharp corners get a bit sharper or blunter by themselves.
const MAX_SHARPER = 10
// From here on a corner looks like a tip.
const ACUTE = 124

interface Corner {
  turn: number
  side: number
}

const listCorners = (placed: PlacedEdges): Corner[] => {
  let first = 0
  return placed.map(({ path, from, to }, index) => {
    if (placed[first]!.path !== path) first = index
    const isEmpty = (at: number) =>
      placed[at]!.from.x === placed[at]!.to.x &&
      placed[at]!.from.y === placed[at]!.to.y
    let last = index
    do {
      last -= 1
      if (last < first)
        last = placed.findLastIndex((edge) => edge.path === path)
    } while (last !== index && isEmpty(last))
    const [into, out] = [
      minus(placed[last]!.to, placed[last]!.from),
      minus(to, from),
    ]
    return {
      turn: Math.abs(turnTo(into, out)),
      side: Math.min(lengthOf(into), lengthOf(out)),
    }
  })
}

const hasCorner = (
  { outline }: Reading,
  placed: PlacedEdges,
  isWorse: (now: number, before: number) => boolean
) => {
  const known = listCorners(outline.edges)
  return listCorners(placed).some(
    ({ turn, side }, index) =>
      side >= MIN_SPIKE_SIDE && isWorse(turn, known[index]!.turn)
  )
}

// Whether lines tilt or corners turn round.
const isDistorted = (
  reading: Reading,
  placed: PlacedEdges,
  positions: Point[]
) => {
  const isBent = reading.outline.segments.some(({ controls, length }) => {
    if (length < 8) return false
    const [first, last] = [controls[0]!, controls.at(-1)!]
    const old = minus(last, first)
    const now = minus(
      placeAnchor(last, positions),
      placeAnchor(first, positions)
    )
    const along = dot(old, now)
    if (along < 0) return true
    if (controls.length > 2) return false
    const isLevel = old.x === 0 || old.y === 0
    if (isLevel && Math.abs(old.x === 0 ? now.x : now.y) >= 2) return true
    const size = lengthOf(now)
    return length >= 25 && size > 4 && along < MAX_TILT * length * size
  })
  if (isBent) return true
  return hasCorner(
    reading,
    placed,
    (now, before) => now > SPIKE && now > before + MAX_SHARPER
  )
}

const findIssue = (
  reading: Reading,
  placed: PlacedEdges,
  positions: Point[],
  factor: Point,
  known: Contacts
): WeightIssue | null => {
  const { outline, stemSpans, gapSpans, weight } = reading
  const { edges } = outline
  if (positions.some(({ x, y }) => !Number.isFinite(x + y))) return 'noRoom'
  const stemSize = Math.max(weight.x, weight.y)
  const areas = areasOf(edges)
  const isFlipped = [...areasOf(placed)].some(
    ([path, area]) => areas.get(path) !== 0 && area * areas.get(path)! <= 0
  )
  const crossings = findCrossings(edges)
  const gaps = gapSpans.map((span) => {
    const least = Math.min(span.size, stemSize / 2)
    const share = openingOf(span, positions) / least
    return { share, length: span.edge.length, size: span.size }
  })
  const lengthBelow = (least: number, minSize = 0) =>
    gaps.reduce(
      (sum, { share, length, size }) =>
        share < least && size >= minSize ? sum + length : sum,
      0
    )
  const contacts = compareContacts(known, placed, factor)
  const { turned, narrowest } = contacts
  const usual = stemSize * stemSize
  if (isFlipped || narrowest < 0 || turned > usual * TURNED.most) {
    return 'noRoom'
  }
  const { unevenShare } = measureSpans(
    stemSpans,
    [],
    outline.points,
    positions,
    factor
  )
  if (unevenShare > MAX_UNEVEN_SHARE) return explainMiss(reading, factor)
  if (lengthBelow(FILLED, stemSize * SLIVER) > stemSize * MAX_FILLED) {
    return 'noRoom'
  }
  if (isDistorted(reading, placed, positions)) return 'distorted'
  // Where two strokes meet, more weight always fills a bit between them.
  const isTight =
    contacts.isTouching ||
    lengthBelow(TIGHT) > stemSize / 2 ||
    turned > usual * TURNED.usual ||
    hasNewCrossing(placed, crossings, stemSize * MAX_OVERLAP)
  if (isTight) return 'tight'
  return contacts.isApart || narrowest < NARROW ? 'loose' : null
}

export const inspectWeight = (
  reading: Reading,
  positions: Point[],
  factor: Point,
  known: Contacts
) => {
  const placed = placeEdges(reading.outline.edges, positions)
  return {
    issue: findIssue(reading, placed, positions, factor, known),
    isSharper: hasCorner(
      reading,
      placed,
      (now, before) => now > ACUTE && before <= ACUTE
    ),
  }
}
