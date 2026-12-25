import type { StrokeNode } from '@/domain'
import { directionOf, distance, pointAt, type Point } from '@/lib/curves/bezier'
import type { StrokeWeight } from '@/lib/strokes/strokeDefaults'
import {
  directionAt,
  listSegments,
  weightAlong,
} from '@/lib/strokes/strokeLine'
import { smoothPoints, STEP } from '@/lib/writing/smooth'
import { readWidths, type StrokeWidth } from '@/lib/writing/widths'

export interface DrawnPoint extends Point {
  // How wide the stroke is there, of its weight.
  share: number
}

// Where the round nib was and how big.
export interface InkPlace extends Point {
  radius: number
}

export interface Ink {
  places: InkPlace[]
  // Set where the stroke is cut off straight: the way it was going there.
  cuts?: { start: Point; end: Point }
}

// Thinner, both sides would end up on the same whole units.
const MIN_RADIUS = 1.5

const meanOf = ({ x, y }: StrokeWeight) => (x + y) / 2

const makeRadius = (share: number, weight: number) =>
  Math.max(MIN_RADIUS, (share * weight) / 2)

// For where a line is so short that it has no direction.
const makeDot = ({ x, y, share }: DrawnPoint, weight: StrokeWeight): Ink => ({
  places: [{ x, y, radius: makeRadius(share, meanOf(weight)) }],
})

const cutOff = (places: InkPlace[]): Ink['cuts'] => {
  // A hand turns off right at the end, which must not turn the cut.
  const farFrom = (from: InkPlace, others: InkPlace[]) =>
    others.find((place) => distance(from, place) > from.radius / 2) ??
    others.at(-1)!
  const [first, last] = [places[0]!, places.at(-1)!]
  const start = directionOf(first, farFrom(first, places.slice(1)))
  const end = directionOf(farFrom(last, places.toReversed().slice(1)), last)
  return start && end ? { start, end } : undefined
}

// The ink while the hand still draws: nothing is fitted, so it keeps up.
export const inkOfDrawing = (
  points: DrawnPoint[],
  weight: StrokeWeight,
  shake: number,
  isCut: boolean
): Ink => {
  if (points.length < 2) return makeDot(points[0]!, weight)
  const line = smoothPoints(points, Math.max(shake, meanOf(weight) / 10))
  const last = line.length - 1
  // Over a shorter way, a trembling hand would keep changing the weight.
  const reach = Math.max(3, Math.round(meanOf(weight) / 4 / STEP))
  const places = line.map(({ x, y }, index) => {
    const direction = directionOf(
      line[Math.max(0, index - reach)]!,
      line[Math.min(last, index + reach)]!
    )
    return {
      x,
      y,
      radius: makeRadius(
        points[index]!.share,
        direction ? weightAlong(weight, direction) : meanOf(weight)
      ),
    }
  })
  return { places, cuts: isCut ? cutOff(places) : undefined }
}

const LONGEST_STEP = 6
const MIN_STEPS = 8

export interface Written {
  line: StrokeNode[]
  widths: StrokeWidth[]
}

export const inkOfWritten = (
  { line, widths }: Written,
  weight: StrokeWeight,
  isCut: boolean
): Ink => {
  const steps = listSegments(line).flatMap(({ curve }) => {
    const reach = curve
      .slice(1)
      .reduce((sum, point, index) => sum + distance(curve[index]!, point), 0)
    const count = Math.max(MIN_STEPS, Math.ceil(reach / LONGEST_STEP))
    return Array.from({ length: count + 1 }, (_, step) => ({
      ...pointAt(curve, step / count),
      weight: weightAlong(weight, directionAt(curve, step / count)),
    }))
  })
  const lengths = [0]
  for (let index = 1; index < steps.length; index += 1) {
    lengths.push(
      lengths[index - 1]! + distance(steps[index - 1]!, steps[index]!)
    )
  }
  const total = lengths.at(-1)!
  const shareAt = readWidths(widths)
  if (total < 1) {
    return makeDot({ ...steps[0]!, share: shareAt(0) }, weight)
  }
  const places = steps.map(({ x, y, weight: own }, index) => ({
    x,
    y,
    radius: makeRadius(shareAt(lengths[index]! / total), own),
  }))
  return { places, cuts: isCut ? cutOff(places) : undefined }
}
