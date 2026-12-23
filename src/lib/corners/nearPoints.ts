import { distance, pointAt, roundPoint, type Point } from '@/lib/curves/bezier'
import type { Contour } from '@/lib/curves/contour'
import {
  curveOf,
  lengthOf,
  nextSegment,
  previousSegment,
  readTangents,
} from '@/lib/corners/outline'
import { takeRange } from '@/lib/corners/restoreCorners'

const NEAR = 16
const OFF = 2
const SEARCH_STEPS = 24

interface Merge {
  corner: number
  isBefore: boolean
}

// Where a segment, drawn on beyond its end, comes closest to the corner.
const extend = (
  contour: Contour,
  segment: number,
  corner: Point,
  isBefore: boolean
) => {
  const curve = curveOf(contour, segment)
  const points = isBefore ? curve : curve.toReversed()
  const reach =
    (2 * distance(points.at(-1)!, corner)) /
    Math.max(1, distance(points.at(-2)!, points.at(-1)!) * (points.length - 1))
  let best = { at: 1, off: Infinity }
  for (let step = 0; step <= SEARCH_STEPS; step += 1) {
    const at = 1 + (reach * step) / SEARCH_STEPS
    const off = distance(pointAt(points, at), corner)
    if (off < best.off) best = { at, off }
  }
  return best.off <= OFF
    ? { at: isBefore ? best.at : 1 - best.at, point: pointAt(points, best.at) }
    : null
}

const readMerge = (contour: Contour, { corner, isBefore }: Merge) => {
  const near = isBefore
    ? previousSegment(contour, corner)
    : nextSegment(contour, corner)
  if (near === null || lengthOf(contour, near) > NEAR) return null
  const knot = isBefore ? near : (near + 1) % contour.knots.length
  const long = isBefore
    ? previousSegment(contour, knot)
    : nextSegment(contour, knot)
  if (
    long === null ||
    long === near ||
    contour.segments[long]!.kind === 'other' ||
    contour.segments[near]!.kind === 'other' ||
    lengthOf(contour, long) < lengthOf(contour, near) ||
    contour.knots[knot]!.name ||
    !readTangents(contour, knot)?.isSmooth
  ) {
    return null
  }
  const end = extend(contour, long, contour.knots[corner]!, isBefore)
  return end && { near, knot, long, ...end }
}

const applyMerge = (contour: Contour, merge: Merge): Contour => {
  const { near, knot, long, at, point } = readMerge(contour, merge)!
  const corner = { ...contour.knots[merge.corner]!, ...roundPoint(point) }
  const far = curveOf(contour, long).at(merge.isBefore ? 0 : -1)!
  const extended = takeRange(
    contour.segments[long]!,
    curveOf(contour, long),
    merge.isBefore ? { from: 0, to: at } : { from: at, to: 1 },
    merge.isBefore ? far : corner,
    merge.isBefore ? corner : far
  )
  const segments = contour.segments
    .map((old, index) => (index === long ? extended : old))
    .filter((_, index) => index !== near)
  return {
    ...contour,
    knots: contour.knots
      .map((old, index) => (index === merge.corner ? corner : old))
      .filter((_, index) => index !== knot),
    // Without the first point, the path begins one segment later.
    segments:
      knot === 0 && !merge.isBefore
        ? [...segments.slice(1), segments[0]!]
        : segments,
  }
}

// A point right beside a corner belongs to it: an arc that ended there would be
// far smaller than the one at the other side of the stroke. Takes the same
// contour of every master.
export const mergeNearPoints = (
  contours: Contour[],
  knotIds: string[],
  reachOf: (knotId: string) => number
) => {
  const merged = new Set<string>()
  let result = contours
  for (const knotId of knotIds) {
    for (const isBefore of [true, true, false, false]) {
      const corner = result[0]!.knots.findIndex(({ id }) => id === knotId)
      const merge = { corner, isBefore }
      const found = result.map((contour) => readMerge(contour, merge))
      const isWanted = found.every(
        (one, master) =>
          one &&
          reachOf(knotId) > lengthOf(result[master]!, one.near) &&
          !knotIds.includes(result[0]!.knots[one.knot]!.id)
      )
      if (!isWanted) continue
      result = result.map((contour) => applyMerge(contour, merge))
      merged.add(knotId)
    }
  }
  return { contours: result, merged }
}
