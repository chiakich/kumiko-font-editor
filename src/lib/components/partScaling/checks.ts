import {
  type Point,
  type Span,
  EPSILON,
  placeAnchor,
  faceNormal,
} from '@/lib/components/partScaling/outline'
import { blendByDirection } from '@/lib/components/partScaling/stems'

const turnOf = (a: Point, b: Point, c: Point) =>
  (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)

interface PlacedEdge {
  path: number
  segment: number
  from: Point
  to: Point
}

// Separate strokes may overlap by design, so those are told apart by contour.
const crossingKeyOf = (a: PlacedEdge, b: PlacedEdge) => {
  const [first, second] =
    a.path === b.path
      ? [`s${Math.min(a.segment, b.segment)}`, Math.max(a.segment, b.segment)]
      : [`p${Math.min(a.path, b.path)}`, Math.max(a.path, b.path)]
  return `${first}:${second}`
}

export const findCrossings = (edges: PlacedEdge[]) => {
  const keys = new Set<string>()
  const boxes = edges.map((edge) => ({
    ...edge,
    xMin: Math.min(edge.from.x, edge.to.x),
    xMax: Math.max(edge.from.x, edge.to.x),
    yMin: Math.min(edge.from.y, edge.to.y),
    yMax: Math.max(edge.from.y, edge.to.y),
  }))
  boxes.sort((left, right) => left.xMin - right.xMin)
  for (let first = 0; first < boxes.length; first += 1) {
    const a = boxes[first]!
    for (let second = first + 1; second < boxes.length; second += 1) {
      const b = boxes[second]!
      if (b.xMin > a.xMax) {
        break
      }
      if (
        a.yMin <= b.yMax &&
        b.yMin <= a.yMax &&
        turnOf(a.from, a.to, b.from) * turnOf(a.from, a.to, b.to) < -EPSILON &&
        turnOf(b.from, b.to, a.from) * turnOf(b.from, b.to, a.to) < -EPSILON
      ) {
        keys.add(crossingKeyOf(a, b))
      }
    }
  }
  return keys
}

const STEM_TOLERANCE = 1 / 6

export const areasOf = (edges: PlacedEdge[]) => {
  const areas = new Map<number, number>()
  for (const { from, to, path } of edges) {
    areas.set(path, (areas.get(path) ?? 0) + from.x * to.y - to.x * from.y)
  }
  return areas
}

export const measureSpans = (
  stemSpans: Span[],
  gapSpans: Span[],
  base: Point[],
  positions: Point[],
  stemFactor: Point
) => {
  let stemLength = 0
  let unevenLength = 0
  for (const { edge, start, end, size } of stemSpans) {
    const along = faceNormal(edge, base)
    const from = placeAnchor(start, positions)
    const to = placeAnchor(end, positions)
    const wanted = size * blendByDirection(along, stemFactor.x, stemFactor.y)
    const got = (from.x - to.x) * along.x + (from.y - to.y) * along.y
    stemLength += edge.length
    // Rounding alone can move each face by half a unit.
    if (Math.abs(got - wanted) > Math.max(1.5, wanted * STEM_TOLERANCE)) {
      unevenLength += edge.length
    }
  }
  let narrowestCounter = 1
  for (const { edge, start, end } of gapSpans) {
    const along = faceNormal(edge, base)
    const reach = (points: Point[]) => {
      const from = placeAnchor(start, points)
      const to = placeAnchor(end, points)
      return (to.x - from.x) * along.x + (to.y - from.y) * along.y
    }
    const expected = reach(base)
    if (expected > EPSILON) {
      narrowestCounter = Math.min(narrowestCounter, reach(positions) / expected)
    }
  }
  return {
    unevenShare: stemLength > 0 ? unevenLength / stemLength : 0,
    narrowestCounter,
  }
}
