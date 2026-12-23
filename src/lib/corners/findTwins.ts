import { distance, pointAt, type Point } from '@/lib/curves/bezier'
import {
  curveOf,
  meetLines,
  move,
  nextSegment,
  RADIANS,
  type Outline,
  type Rounding,
} from '@/lib/corners/outline'

const LONGEST = 4
const STEPS = 6
const SAME_TURN = 8 * RADIANS
const SAME_UNITS = 3
const SAME_LEG = 0.35
const SAME_GAP = 0.2

interface Shape {
  turn: number
  // From its ends to the sharp corner, the shorter one first.
  legs: number[]
  // From the sharp corner to the curve.
  gap: number
  radius: number
}

const readShape = (
  { contour, tangents }: Outline,
  first: number,
  count: number,
  turn: number
): Shape | null => {
  const { knots } = contour
  const [start, end] = [knots[first]!, knots[(first + count) % knots.length]!]
  const into = tangents[first]?.into
  const out = tangents[(first + count) % knots.length]?.out
  const meet = into && out && meetLines(start, into, end, out)
  if (!meet || meet.ahead <= 0 || meet.back <= 0) return null
  const corner = move(start, into, meet.ahead)
  const points = Array.from({ length: count }, (_, step) => {
    const curve = curveOf(contour, (first + step) % knots.length)
    return Array.from({ length: STEPS + 1 }, (_, at) =>
      pointAt(curve, at / STEPS)
    )
  }).flat()
  return {
    turn,
    legs: [meet.ahead, meet.back].toSorted((one, other) => one - other),
    gap: Math.min(...points.map((point: Point) => distance(point, corner))),
    radius: distance(start, end) / 2 / Math.sin(Math.abs(turn) / 2),
  }
}

const isAlike = (one: Shape, other: Shape) => {
  const isNear = (value: number, wanted: number, share: number) =>
    Math.abs(value - wanted) <= Math.max(SAME_UNITS, wanted * share)
  const lengthOf = ({ legs }: Shape) => legs[0]! + legs[1]!
  return (
    Math.abs(one.turn - other.turn) <= SAME_TURN &&
    isNear(one.legs[0]!, other.legs[0]!, SAME_LEG) &&
    isNear(one.legs[1]!, other.legs[1]!, SAME_LEG) &&
    // Just as full, whatever its size.
    isNear(one.gap, (other.gap * lengthOf(one)) / lengthOf(other), SAME_GAP)
  )
}

interface FindTwinsOptions {
  turns: number[]
  // Whether the outline goes on flat before and after these segments.
  isOpen: (segments: number[], radius: number) => boolean
}

// The four corners of a box differ by a unit, and must not end up different
// because only some of them are round enough to tell.
export const findTwins = (
  outline: Outline,
  found: Rounding[],
  { turns, isOpen }: FindTwinsOptions
): Rounding[] => {
  const { contour, tangents } = outline
  const size = contour.segments.length
  const listOf = ({ first, count }: Pick<Rounding, 'first' | 'count'>) =>
    Array.from({ length: count }, (_, step) => (first + step) % size)
  const models = found.flatMap((rounding) => {
    const { first, count, corners, turn, isHalfCircle } = rounding
    return corners === 1 && !isHalfCircle
      ? (readShape(outline, first, count, turn) ?? [])
      : []
  })
  const taken = new Set(found.flatMap(listOf))
  if (models.length === 0) return []
  return turns.flatMap((firstTurn, first) => {
    let turn = 0
    let segment: number | null = first
    for (let count = 1; count <= LONGEST && count < size; count += 1) {
      const own: number = turns[segment]!
      if (own * firstTurn <= 0 || taken.has(segment)) return []
      turn += own
      const shape = readShape(outline, first, count, turn)
      const rounding = { first, count, turn }
      if (
        shape &&
        models.some((model) => isAlike(shape, model)) &&
        isOpen(listOf(rounding), shape.radius)
      ) {
        listOf(rounding).forEach((one) => taken.add(one))
        const { radius } = shape
        return { ...rounding, corners: 1 as const, radius, isHalfCircle: false }
      }
      segment = nextSegment(contour, (segment + 1) % contour.knots.length)
      if (segment === null || !tangents[segment]?.isSmooth) return []
    }
    return []
  })
}
