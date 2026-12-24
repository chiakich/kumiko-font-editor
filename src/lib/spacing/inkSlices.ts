import type { PathData } from '@/domain'
import { tracePoints, type Axis, type Point } from '@/lib/curves/bezier'
import { listCurves, readContour } from '@/lib/curves/contour'
import { measurePoints, type InkBox } from '@/lib/curves/inkBox'

const CURVE_STEPS = 8

interface Outline {
  points: Point[]
  closed: boolean
  box: InkBox
}

// Outlines that move together, traced once to be sliced many times.
export interface Shape {
  outlines: Outline[]
  box: InkBox
}

// Ink along an axis, where a line across the shape meets it.
export interface Slice {
  from: number
  to: number
}

// With the outlines that its two edges belong to.
export interface InkSlice extends Slice {
  first: number
  last: number
}

export const acrossOf = (axis: Axis): Axis => (axis === 'x' ? 'y' : 'x')

export const lowOf = (box: InkBox, axis: Axis) =>
  axis === 'x' ? box.xMin : box.yMin

export const highOf = (box: InkBox, axis: Axis) =>
  axis === 'x' ? box.xMax : box.yMax

const traceOutline = (path: PathData): Outline => {
  const contour = readContour(path)
  const points = contour
    ? [
        contour.knots[0]!,
        ...contour.segments.flatMap((_, index) =>
          listCurves(contour, index).flatMap((curve) =>
            tracePoints(curve, CURVE_STEPS).slice(1)
          )
        ),
      ]
    : path.nodes
  return { closed: path.closed, points, box: measurePoints(points) }
}

export const readShape = (paths: PathData[]): Shape => {
  const outlines = paths.map(traceOutline)
  return {
    outlines,
    box: measurePoints(outlines.flatMap(({ points }) => points)),
  }
}

const listCrossings = ({ points, box }: Outline, axis: Axis, at: number) => {
  const across = acrossOf(axis)
  const crossings: Array<{ place: number; turn: number }> = []
  if (at < lowOf(box, across) || at > highOf(box, across)) return crossings
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1]!
    const to = points[index]!
    if (from[across] > at === to[across] > at) continue
    const share = (at - from[across]) / (to[across] - from[across])
    crossings.push({
      place: from[axis] + share * (to[axis] - from[axis]),
      turn: to[across] > from[across] ? 1 : -1,
    })
  }
  return crossings
}

export const sliceShape = (
  { outlines }: Shape,
  axis: Axis,
  at: number
): InkSlice[] => {
  const slices: InkSlice[] = []
  const crossings: Array<{ place: number; turn: number; outline: number }> = []
  outlines.forEach((outline, index) => {
    const own = listCrossings(outline, axis, at)
    if (outline.closed) {
      crossings.push(
        ...own.map((crossing) => ({ ...crossing, outline: index }))
      )
    } else if (own.length > 0) {
      const places = own.map(({ place }) => place)
      slices.push({
        from: Math.min(...places),
        to: Math.max(...places),
        first: index,
        last: index,
      })
    }
  })
  crossings.sort((left, right) => left.place - right.place)
  let winding = 0
  let start = crossings[0]
  for (const crossing of crossings) {
    if (winding === 0) start = crossing
    winding += crossing.turn
    if (winding === 0) {
      slices.push({
        from: start!.place,
        to: crossing.place,
        first: start!.outline,
        last: crossing.outline,
      })
    }
  }
  return slices.sort((left, right) => left.from - right.from)
}

// A line across shapes, that stands for a stretch as wide as its weight.
export interface InkLine {
  at: number
  weight: number
  slices: Array<Slice & { shape: number }>
}

const SAMPLES = 48
const MIN_SAMPLES = 3

// With some lines wherever another shape starts or ends.
export const sliceLines = (shapes: Shape[], axis: Axis): InkLine[] => {
  const across = acrossOf(axis)
  const ends = [
    ...new Set(
      shapes.flatMap(({ box }) => [lowOf(box, across), highOf(box, across)])
    ),
  ].sort((left, right) => left - right)
  const size = ends.at(-1)! - ends[0]!
  return ends.slice(1).flatMap((end, index) => {
    const start = ends[index]!
    const count = Math.max(
      MIN_SAMPLES,
      Math.ceil(((end - start) / size) * SAMPLES)
    )
    const weight = (end - start) / count
    return Array.from({ length: count }, (_, step) => {
      const at = start + (step + 0.5) * weight
      return {
        at,
        weight,
        slices: shapes
          .flatMap((shape, index) =>
            sliceShape(shape, axis, at).map(({ from, to }) => ({
              from,
              to,
              shape: index,
            }))
          )
          .sort((left, right) => left.from - right.from),
      }
    })
  })
}

export const median = (values: number[]) => {
  const sorted = [...values].sort((left, right) => left - right)
  const middle = sorted.length >> 1
  return sorted.length % 2
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2
}
