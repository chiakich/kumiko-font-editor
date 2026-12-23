import type { PathData } from '@/domain'
import { cutSegment } from '@/lib/curves/addExtremes'
import { mix, roundPoint, type Point } from '@/lib/curves/bezier'
import {
  listCurves,
  makeHandle,
  nextKnot,
  readContour,
  writeContour,
  type Contour,
  type Segment,
} from '@/lib/curves/contour'

// The same place in every master that has the same points.
export interface CurvePlace {
  segment: number
  // A quadratic segment has one curve for each handle.
  curve: number
  t: number
}

export const findCurvePlace = (
  path: PathData,
  nodeIds: string[],
  t: number
): CurvePlace | null => {
  const contour = readContour(path)
  if (!contour) return null
  const { knots, segments } = contour
  if (nodeIds.length === 2) {
    const segment = segments.findIndex(
      ({ kind }, index) =>
        kind === 'line' &&
        knots[index]!.id === nodeIds[0] &&
        nextKnot(contour, index).id === nodeIds[1]
    )
    return segment < 0 ? null : { segment, curve: 0, t }
  }
  const segment = segments.findIndex(({ handles }) =>
    handles.some(({ id }) => id === nodeIds[1])
  )
  const { kind, handles } = segments[segment] ?? {}
  if (!handles || kind === 'other') return null
  const curve =
    kind === 'quadratic' ? handles.findIndex(({ id }) => id === nodeIds[1]) : 0
  return { segment, curve, t }
}

const shift = <T extends Point>(point: T, { x, y }: Point): T => ({
  ...point,
  ...roundPoint({ x: point.x + x, y: point.y + y }),
})

const replaceAt = <T>(list: T[], index: number, items: T[]) => [
  ...list.slice(0, index),
  ...items,
  ...list.slice(index + 1),
]

const lineAsCurve = (from: Point, to: Point): Segment => ({
  kind: 'cubic',
  handles: [1 / 3, 2 / 3].map((t) => makeHandle(roundPoint(mix(from, to, t)))),
  isChanged: true,
})

// With a pull, a line becomes a curve, and the new point moves that far.
export const insertPoint = (
  path: PathData,
  { segment, curve, t }: CurvePlace,
  pull?: Point
): { path: PathData; nodeId: string } | null => {
  const contour = readContour(path)
  const target = contour?.segments[segment]
  if (!contour || !target || target.kind === 'other') return null
  const curves = listCurves(contour, segment)
  if (!curves[curve]) return null
  const isLine = target.kind === 'line'
  const cut = cutSegment(
    contour,
    segment,
    curves,
    curves.map((_, index) => (index === curve ? [t] : []))
  )
  // The join before a later quadratic curve became a point too.
  const at = curve > 0 ? 2 : 1
  const inserted = cut.knots[at]!
  cut.knots[at] = { ...inserted, smooth: !isLine || pull !== undefined }
  if (pull && isLine) {
    const ends = [cut.knots[0]!, inserted, nextKnot(contour, segment)]
    cut.segments = [0, 1].map((index) =>
      lineAsCurve(ends[index]!, ends[index + 1]!)
    )
  }
  if (pull && (pull.x !== 0 || pull.y !== 0)) {
    const [before, after] = [cut.segments[at - 1]!, cut.segments[at]!]
    const knot = shift(inserted, pull)
    cut.knots[at] = { ...cut.knots[at], x: knot.x, y: knot.y }
    if (isLine) {
      const start = cut.knots[0]!
      const end = nextKnot(contour, segment)
      before.handles = [
        makeHandle(roundPoint(mix(start, knot, 1 / 3))),
        makeHandle(shift(knot, { x: -pull.x, y: -pull.y })),
      ]
      after.handles = [
        makeHandle(shift(knot, pull)),
        makeHandle(roundPoint(mix(knot, end, 2 / 3))),
      ]
    } else {
      before.handles = [
        ...before.handles.slice(0, -1),
        shift(before.handles.at(-1)!, pull),
      ]
      after.handles = [
        shift(after.handles[0]!, pull),
        ...after.handles.slice(1),
      ]
    }
  }
  const knots = replaceAt(contour.knots, segment, cut.knots)
  if (pull && isLine && (pull.x !== 0 || pull.y !== 0)) {
    for (const index of [segment, (segment + 2) % knots.length]) {
      knots[index] = { ...knots[index]!, smooth: false }
    }
  }
  const segments = replaceAt(contour.segments, segment, cut.segments)
  return {
    path: writeContour({ path, knots, segments }),
    nodeId: inserted.id,
  }
}

export const lineToCurve = (
  path: PathData,
  startNodeId: string,
  endNodeId: string
): { path: PathData; handleIds: string[] } | null => {
  const contour = readContour(path)
  const place = findCurvePlace(path, [startNodeId, endNodeId], 0)
  if (!contour || !place) return null
  const start = place.segment
  const end = (start + 1) % contour.knots.length
  const curve = lineAsCurve(contour.knots[start]!, contour.knots[end]!)
  const result: Contour = {
    path,
    knots: contour.knots.map((knot, index) =>
      index === start || index === end ? { ...knot, smooth: true } : knot
    ),
    segments: contour.segments.with(start, curve),
  }
  return {
    path: writeContour(result),
    handleIds: curve.handles.map(({ id }) => id),
  }
}

export const findPlaceOnLine = (from: Point, to: Point, point: Point) => {
  const size = (to.x - from.x) ** 2 + (to.y - from.y) ** 2
  return size === 0
    ? 0.5
    : ((point.x - from.x) * (to.x - from.x) +
        (point.y - from.y) * (to.y - from.y)) /
        size
}
