import { cross, dot, type Point } from '@/lib/curves/bezier'
import {
  crossInk,
  listContoursAt,
  listEdges,
  move,
  placeOn,
  unit,
  type Chord,
  type Ink,
  type InkEdge,
} from '@/lib/measure/ink'

export type StrokeWay = 'level' | 'upright'

export interface StrokeThickness {
  start: Point
  end: Point
  size: number
  // Null where it is neither clearly level nor clearly upright.
  way: StrokeWay | null
}

export interface Gap {
  start: Point
  end: Point
  size: number
}

// Cosine between a side of a stroke and the line across it.
const FACING = Math.cos(Math.PI / 5)
// A stroke is longer than thick; its ends do not face each other as sides.
const MIN_LENGTH = 0.6
// Past the end of its sides a stroke is still meant within its own thickness.
const REACH = 1
const REACH_COST = 2
const ACROSS = Math.cos((8 * Math.PI) / 180)
// A stroke that tapers has no one thickness to compare.
const PARALLEL = Math.cos((3 * Math.PI) / 180)
const MIN_WAY_LENGTH = 2
// The foot of a serif is level too, but has nothing long above it.
const MIN_SHORT_SIDE = 0.5
// Across a corner or a joint the ink is only so thick at one place.
const STEADY = 0.8
const STEADY_PLACES = [-1, -0.67, -0.33, 0.33, 0.67, 1]
// Through a crossing a line runs along the other stroke.
const ALONG = 1.6
const FREE = 1.15
const FREE_PLACES = [0.5, 1, 1.5, 2, 3].flatMap((place) => [place, -place])
// How much a stroke may change and bend on its way, and how it is followed.
const SAME = 0.1
const BEND = { ofSize: 0.12, ofWay: 0.03 }
const STEPS = { ofSize: 0.25, ofLength: 0.05 }
const MAX_WAY = 4
const INSET = 1
const NEAR = 64
const EPSILON = 1e-6
const REFINEMENTS = 3
const SCAN_WAYS = 24

const inkAt = (pieces: Chord[], point: Point) =>
  pieces.find((piece) => {
    const place = placeOn(piece, point)
    return place >= 0 && place <= piece.size
  }) ?? null

const normalAlong = ({ along }: InkEdge, way: Point): Point => {
  const normal = { x: -along.y, y: along.x }
  return dot(normal, way) < 0 ? { x: -normal.x, y: -normal.y } : normal
}

// The line across a stroke that stands as straight as it can on both sides.
const crossStroke = (ink: Ink, base: Point, first: Point): Chord | null => {
  let way = first
  let chord: Chord | null = null
  for (let step = 0; step < REFINEMENTS; step += 1) {
    chord = inkAt(crossInk(ink, base, way), base)
    if (!chord) return null
    const start = normalAlong(chord.startEdge, way)
    const end = normalAlong(chord.endEdge, way)
    if (dot(start, way) < FACING || dot(end, way) < FACING) return null
    way = unit({ x: start.x + end.x, y: start.y + end.y })
  }
  return chord
}

type Line = Pick<Chord, 'start' | 'end' | 'size'>

const middleOf = ({ start, end }: Line): Point => ({
  x: (start.x + end.x) / 2,
  y: (start.y + end.y) / 2,
})

const wayOf = ({ start, end }: Line): Point =>
  unit({ x: end.x - start.x, y: end.y - start.y })

// The ink a few thicknesses further along the stroke.
const crossFurther = (ink: Ink, line: Line, place: number): Chord | null => {
  const way = wayOf(line)
  const along = { x: -way.y, y: way.x }
  const base = move(middleOf(line), along, place * line.size)
  return inkAt(crossInk(ink, base, way), base)
}

// Whether the ink stays as thick for as long as it is thick.
const isSteady = (ink: Ink, chord: Chord) => {
  const isThick = STEADY_PLACES.map((place) => {
    const other = crossFurther(ink, chord, place)
    return other !== null && other.size >= chord.size * STEADY
  })
  return isThick.some(
    (isHere, index) => isHere && isThick[index + 1] && isThick[index + 2]
  )
}

const readWay = (ink: Ink, chord: Chord): StrokeWay | null => {
  const { start, end, size, startEdge, endEdge } = chord
  const isEven = Math.abs(dot(startEdge.along, endEdge.along)) >= PARALLEL
  const runs = [startEdge.run, endEdge.run]
  if (
    !isEven ||
    Math.max(...runs) < size * MIN_WAY_LENGTH ||
    Math.min(...runs) < size * MIN_SHORT_SIDE
  ) {
    return null
  }
  const isLevel = Math.abs(end.y - start.y) >= size * ACROSS
  if (!isLevel && Math.abs(end.x - start.x) < size * ACROSS) return null
  if (!isSteady(ink, chord)) return null
  return isLevel ? 'level' : 'upright'
}

const toThickness = (chord: Chord, way: StrokeWay | null): StrokeThickness => ({
  start: chord.start,
  end: chord.end,
  size: chord.size,
  way,
})

interface NearEdge {
  edge: InkEdge
  shift: number
  past: number
  least: number
}

const readNear = (edge: InkEdge, point: Point): NearEdge => {
  const offset = { x: point.x - edge.from.x, y: point.y - edge.from.y }
  const place = dot(offset, edge.along)
  const past = Math.max(0, -place, place - edge.length)
  return {
    edge,
    shift: place < 0 ? past : -past,
    past,
    least: Math.abs(cross(edge.along, offset)) + past * REACH_COST,
  }
}

// The edges from near to far, as mostly only the nearest are needed.
const iterNearEdges = function* (ink: Ink, point: Point) {
  const groups = ink.flatMap((contour) =>
    contour.groups.map(({ edges, middle, reach }) => ({
      edges,
      near: null as NearEdge[] | null,
      // None of its edges is nearer.
      least: Math.hypot(
        Math.max(0, Math.abs(point.x - middle.x) - reach.x - EPSILON),
        Math.max(0, Math.abs(point.y - middle.y) - reach.y - EPSILON)
      ),
    }))
  )
  let left = groups.reduce((sum, { edges }) => sum + edges.length, 0)
  // Ends for broken numbers too, which are never near.
  for (let from = 0, to = NEAR; left > 0 && from < to; from = to, to *= 2) {
    const found = groups.flatMap((group) => {
      if (group.least >= to) return []
      group.near ??= group.edges.map((edge) => readNear(edge, point))
      return group.near.filter(({ least }) => least >= from && least < to)
    })
    left -= found.length
    yield* found.sort((a, b) => a.least - b.least)
  }
}

// Where strokes meet and at their ends, the nearest stroke that has two sides.
const findStroke = (ink: Ink, point: Point) => {
  let best: Chord | null = null
  let cost = Infinity
  // Between strokes that cross close together the sides are short.
  let short: Chord | null = null
  for (const { edge, shift, past, least } of iterNearEdges(ink, point)) {
    if (least >= cost) break
    const inset = Math.min(INSET, edge.length / 2) * Math.sign(shift)
    const base = move(point, edge.along, shift + inset)
    const chord = crossStroke(ink, base, { x: -edge.along.y, y: edge.along.x })
    if (!chord || past > chord.size * REACH) continue
    if (
      Math.max(chord.startEdge.run, chord.endEdge.run) <
      chord.size * MIN_LENGTH
    ) {
      if (!short || chord.size < short.size) short = chord
      continue
    }
    const own = chord.size + past * REACH_COST
    if (own < cost) {
      best = chord
      cost = own
    }
  }
  return { best, short }
}

// Whether the line across a stroke is as long close by, clear of the others.
const standsFree = (ink: Ink, chord: Chord) =>
  FREE_PLACES.some((place) => {
    const other = crossFurther(ink, chord, place)
    return other !== null && Math.abs(other.size / chord.size - 1) < FREE - 1
  })

// Strokes drawn one over the other have no outline of their own where they meet.
const listOwnStrokes = (ink: Ink, point: Point): Chord[] =>
  listContoursAt(ink, point)
    .flatMap((contour) => findStroke(contour, point).best ?? [])
    .sort((a, b) => a.size - b.size)

const findShortest = (ink: Ink, point: Point, first: Chord): Chord => {
  let shortest = first
  for (let index = 0; index < SCAN_WAYS; index += 1) {
    const angle = (index * Math.PI) / SCAN_WAYS
    const way = { x: Math.cos(angle), y: Math.sin(angle) }
    const chord = inkAt(crossInk(ink, point, way), point)
    if (chord && chord.size < shortest.size) shortest = chord
  }
  return shortest
}

// A dot has no sides. Near its edge the shortest way only cuts off a corner, so
// it is taken through the middle.
const crossBlob = (ink: Ink, point: Point, first: Chord): Chord => {
  const cut = findShortest(ink, point, first)
  const way = unit({ x: cut.start.y - cut.end.y, y: cut.end.x - cut.start.x })
  const through = inkAt(crossInk(ink, point, way), point)
  if (!through) return cut
  const middle = middleOf(through)
  const whole = findShortest(ink, middle, through)
  const shift = Math.hypot(middle.x - point.x, middle.y - point.y)
  return whole.size > cut.size && shift < whole.size ? whole : cut
}

const findNearStroke = (ink: Ink, point: Point, level: Chord): Chord => {
  const { best, short } = findStroke(ink, point)
  const own = listOwnStrokes(ink, point)
  if (!best && own.length > 1) return own[0]!
  const whole = best ?? crossBlob(ink, point, level)
  const isAlong = ({ size }: Chord) => whole.size > size * ALONG
  return (
    own.find((chord) => isAlong(chord) && standsFree(ink, chord)) ??
    (short && (best ? isAlong(short) : short.size < whole.size) ? short : whole)
  )
}

// Null outside the ink.
export const measureThickness = (
  ink: Ink,
  point: Point
): StrokeThickness | null => {
  const level = inkAt(crossInk(ink, point, { x: 1, y: 0 }), point)
  if (!level) return null
  const stroke = findNearStroke(ink, point, level)
  return toThickness(stroke, readWay(ink, stroke))
}

// The thickness of the stroke that has this piece of outline as a side.
export const measureFromSide = (
  ink: Ink,
  from: Point,
  to: Point
): StrokeThickness | null => {
  const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }
  const length = Math.hypot(to.x - from.x, to.y - from.y)
  const across = { x: (from.y - to.y) / length, y: (to.x - from.x) / length }
  for (const inset of [INSET, -INSET]) {
    const stroke = measureThickness(ink, move(middle, across, inset))
    if (stroke) return stroke
  }
  return null
}

// The white on both sides of a stroke, the narrower first.
export const measureRoom = (
  ink: Ink,
  stroke: StrokeThickness
): [number, number] => {
  const way = wayOf(stroke)
  const middle = middleOf(stroke)
  const pieces = crossInk(ink, middle, way)
  const index = pieces.findIndex((piece) => inkAt([piece], middle))
  const gapAfter = (at: number) => {
    const [piece, next] = [pieces[at], pieces[at + 1]]
    return piece && next
      ? Math.hypot(next.start.x - piece.end.x, next.start.y - piece.end.y)
      : Infinity
  }
  const [before, after] = [gapAfter(index - 1), gapAfter(index)]
  return [Math.min(before, after), Math.max(before, after)]
}

// Whether the stroke goes on straight and as thick for this long, which a tip or
// a place where strokes merge does not.
export const runsOn = (
  ink: Ink,
  stroke: StrokeThickness,
  length: number
): boolean => {
  const { size } = stroke
  const middle = middleOf(stroke)
  const across = wayOf(stroke)
  const step = Math.max(size * STEPS.ofSize, length * STEPS.ofLength)
  let found = 0
  for (const side of [1, -1]) {
    for (let far = step; far <= length * MAX_WAY; far += step) {
      const other = crossFurther(ink, stroke, (side * far) / size)
      const change = other ? other.size - size : -Infinity
      const same = Math.max(size * SAME, INSET)
      if (!other || change < -same) break
      // It crosses another stroke here.
      if (change > same) continue
      const { x, y } = middleOf(other)
      const bend = dot({ x: x - middle.x, y: y - middle.y }, across)
      if (Math.abs(bend) > Math.max(size * BEND.ofSize, far * BEND.ofWay)) break
      found += step
      if (found >= length) return true
    }
  }
  return false
}

export interface Side {
  stroke: StrokeThickness
  way: StrokeWay
  length: number
}

export const listSides = (ink: Ink, minLength: number): Side[] =>
  listEdges(ink).flatMap(({ from, along, length }) => {
    if (
      length < minLength ||
      Math.max(Math.abs(along.x), Math.abs(along.y)) < ACROSS
    ) {
      return []
    }
    const stroke = measureFromSide(ink, from, move(from, along, length))
    return stroke?.way ? [{ stroke, way: stroke.way, length }] : []
  })

const nearestGap = (
  pieces: Chord[],
  point: Point,
  ends: { before: Point; after: Point } | null
): Gap | null => {
  const isBefore = (piece: Chord) => placeOn(piece, point) > 0
  const before = pieces.findLast(isBefore)
  const after = pieces.find((piece) => !isBefore(piece))
  const start = before?.end ?? ends?.before
  const end = after?.start ?? ends?.after
  return (before || after) && start && end
    ? { start, end, size: Math.hypot(end.x - start.x, end.y - start.y) }
    : null
}

export interface Frame {
  advance: number
  // Only in a vertical column does a character have a height.
  cell?: { top: number; height: number }
}

// The white around a point outside the ink. Beside the outermost ink it ends
// where the character ends.
export const measureGaps = (
  ink: Ink,
  point: Point,
  { advance, cell }: Frame
) => {
  const { x, y } = point
  const isInWidth = x >= 0 && x <= advance
  const bottom = cell && cell.top - cell.height
  const isInCell = cell && y <= cell.top && y >= bottom!
  return {
    level: nearestGap(
      crossInk(ink, point, { x: 1, y: 0 }),
      point,
      isInWidth ? { before: { x: 0, y }, after: { x: advance, y } } : null
    ),
    upright: nearestGap(
      crossInk(ink, point, { x: 0, y: 1 }),
      point,
      isInCell ? { before: { x, y: bottom! }, after: { x, y: cell.top } } : null
    ),
  }
}
