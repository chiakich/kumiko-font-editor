import { generateId } from '@/domain/glyphGeometry'
import {
  cross,
  directionOf,
  distance,
  dot,
  subtract,
  turnBetween,
  type Point,
} from '@/lib/curves/bezier'
import type { Contour } from '@/lib/curves/contour'
import { readNoise } from '@/lib/curves/simplify/marks'
import { wrap } from '@/lib/curves/simplify/trail'
import { thinOut } from '@/lib/curves/simplify/thinOut'

const LEAST_POINTS = 12
const DENSE = 3
const STAIR_SHARE = 0.7
const MAX_STAIR = 4
const LEAST_COARSE_TURNS = 40
const COARSE_SHARE = 0.9
const MAX_COARSE_STAIR = 40
// Of a stair, for an edge that is more than one.
const LONG = 3
const INSET = 1.5
const LEAST_NOISE = 0.6
// Of a stair, for what is left of it.
const NOISE = 0.7
const MAX_CUT = 14
const MAX_CUT_POINTS = 3
const LEAST_TURN = 30
// Of the cut. On a round edge they are about as long.
const LEAST_SIDE = 2.2

const withoutStraightOnes = (points: Point[]) => {
  const count = points.length
  return points.filter(({ x, y }, index) => {
    const before = points[(index + count - 1) % count]!
    const after = points[(index + 1) % count]!
    const isBetween = (axis: 'x' | 'y') =>
      before[axis] === after[axis] && (axis === 'x' ? x : y) === before[axis]
    return !isBetween('x') && !isBetween('y')
  })
}

const distanceToLine = (point: Point, from: Point, to: Point) => {
  const way = directionOf(from, to)!
  const gap = subtract(point, from)
  const ahead = Math.max(0, Math.min(distance(from, to), dot(way, gap)))
  return Math.hypot(gap.x - way.x * ahead, gap.y - way.y * ahead)
}

// Where the dots have cut off a corner, its sides still tell where it was.
const sharpen = (points: Point[], noise: number) => {
  const farthest = (from: Point) =>
    points.reduce(
      (best, point, index) =>
        distance(point, from) > distance(points[best]!, from) ? index : best,
      0
    )
  const start = farthest(points[0]!)
  const line = [...points.slice(start), ...points.slice(0, start + 1)]
  const middle = (farthest(line[0]!) - start + points.length) % points.length
  const vertices = [
    ...thinOut(line.slice(0, middle + 1), noise),
    ...thinOut(line.slice(middle), noise)
      .slice(1)
      .map((index) => index + middle),
  ].slice(0, -1)
  const count = vertices.length
  if (count < 4) return points
  const cuts = new Map<number, { end: number; tip: Point }>()
  const at = (index: number) => line[vertices[wrap(index, count)]!]!
  const findTip = (first: number, last: number): Point | null => {
    const [before, from, to, after] = [
      at(first - 1),
      at(first),
      at(last),
      at(last + 1),
    ]
    const [into, across, out] = [
      directionOf(before, from),
      directionOf(from, to),
      directionOf(to, after),
    ]
    const size = distance(from, to)
    if (!into || !across || !out || size > MAX_CUT) return null
    const side = Math.min(distance(before, from), distance(to, after))
    if (side < size * LEAST_SIDE) return null
    if (cross(into, across) * cross(across, out) <= 0) return null
    if (turnBetween(into, out) < LEAST_TURN) return null
    const ahead = cross(subtract(to, from), out) / cross(into, out)
    const tip = { x: from.x + into.x * ahead, y: from.y + into.y * ahead }
    const gaps = Array.from({ length: last - first }, (_, step) =>
      distanceToLine(tip, at(first + step), at(first + step + 1))
    )
    const isOnSide = (point: Point) =>
      Math.min(
        distanceToLine(point, before, tip),
        distanceToLine(point, tip, after)
      ) <= noise
    return Math.min(...gaps) <= noise * 1.5 + 0.5 &&
      Array.from({ length: last - first - 1 }, (_, step) =>
        at(first + 1 + step)
      ).every(isOnSide)
      ? tip
      : null
  }
  for (let index = 0; index < count; index += 1) {
    for (let span = 1; span <= Math.min(MAX_CUT_POINTS, count - 3); span += 1) {
      const tip = findTip(index, index + span)
      if (!tip) continue
      cuts.set(vertices[index]!, {
        end: vertices[wrap(index + span, count)]!,
        tip,
      })
      index += span
      break
    }
  }
  const sharp: Point[] = []
  // One of them may go round the start.
  const skipped = Math.max(
    0,
    ...[...cuts].map(([from, { end }]) => (end < from ? end + 1 : 0))
  )
  for (let index = skipped; index < line.length - 1; index += 1) {
    const cut = cuts.get(index)
    if (!cut) {
      sharp.push(line[index]!)
      continue
    }
    sharp.push(cut.tip)
    if (cut.end <= index) break
    index = cut.end
  }
  return sharp
}

const fromPoints = ({ path }: Contour, points: Point[]): Contour => ({
  path,
  knots: points.map(({ x, y }) => ({
    id: generateId('node'),
    kind: 'oncurve',
    x,
    y,
    segmentType: 'line',
  })),
  segments: points.map(() => ({
    kind: 'line',
    handles: [],
    isChanged: true,
  })),
})

interface Picture {
  contour: Contour
  noise: number
  // How far levelling its stairs has moved the outline.
  moved: number
}

// An edge that goes round the dots of a picture runs through the middle of its
// stairs. Null when it has none.
const levelStairs = (contour: Contour): Picture | null => {
  const { knots } = contour
  const turns = withoutStraightOnes(knots)
  const count = turns.length
  // Few turns are a picture's only with many points between them.
  if (count < LEAST_POINTS && knots.length < count * DENSE) return null
  const lengths = turns.map((point, index) =>
    distance(point, turns[(index + 1) % count]!)
  )
  const isLevel = ({ x, y }: Point, index: number) => {
    const next = turns[(index + 1) % count]!
    return x === next.x || y === next.y
  }
  const levels = turns.filter(isLevel).length
  const diagonals = turns.filter(({ x, y }, index) => {
    const next = turns[(index + 1) % count]!
    return Math.abs(x - next.x) === Math.abs(y - next.y)
  }).length
  const stairs = lengths
    .map((length, index) => Math.min(length, lengths[(index + 1) % count]!))
    .sort((one, other) => one - other)
  const stair = stairs[count >> 1]!
  if (levels + diagonals < count * STAIR_SHARE || stair > MAX_STAIR) {
    return null
  }

  const points: Point[] = []
  turns.forEach((point, index) => {
    const next = turns[(index + 1) % count]!
    const length = lengths[index]!
    const isLong = (other: number) =>
      lengths[(other + count) % count]! > stair * LONG
    const between = (share: number) => ({
      x: point.x + (next.x - point.x) * share,
      y: point.y + (next.y - point.y) * share,
    })
    if (!isLong(index)) {
      points.push(between(0.5))
      return
    }
    const inset = (stair * INSET) / length
    points.push(isLong(index - 1) ? point : between(inset))
    // Where the edge of a round shape turns back.
    points.push(between(0.5))
    if (!isLong(index + 1)) points.push(between(1 - inset))
  })
  const noise = Math.max(LEAST_NOISE, stair * NOISE)
  return {
    contour: fromPoints(contour, sharpen(points, noise)),
    noise,
    moved: stair * NOISE,
  }
}

// Goes round dots so large that levelling them would change the shape.
export const isCoarsePicture = ({ path, knots, segments }: Contour) => {
  if (!path.closed || segments.some(({ kind }) => kind !== 'line')) return false
  const turns = withoutStraightOnes(knots)
  if (turns.length < LEAST_COARSE_TURNS) return false
  const lengths = turns.flatMap((point, index) => {
    const next = turns[(index + 1) % turns.length]!
    return point.x === next.x || point.y === next.y
      ? [distance(point, next)]
      : []
  })
  const middle = lengths.sort((one, other) => one - other)[turns.length >> 1]
  return (
    lengths.length > turns.length * COARSE_SHARE &&
    middle !== undefined &&
    middle > MAX_STAIR &&
    middle < MAX_COARSE_STAIR
  )
}

// Null for an outline that somebody has drawn.
export const readPicture = (contour: Contour): Picture | null => {
  const { path, knots, segments } = contour
  if (
    !path.closed ||
    knots.length < LEAST_POINTS ||
    segments.some(({ kind }) => kind !== 'line') ||
    knots.some(({ name }) => name)
  ) {
    return null
  }
  const stairs = levelStairs(contour)
  if (stairs) return stairs
  const noise = readNoise(
    knots.map((knot, index) =>
      distance(knot, knots[(index + 1) % knots.length]!)
    )
  )
  return noise > 0
    ? { contour: fromPoints(contour, sharpen(knots, noise)), noise, moved: 0 }
    : null
}
