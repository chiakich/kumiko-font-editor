import {
  type Point,
  type Span,
  EPSILON,
  placeAnchor,
  directionOf,
  faceNormal,
  windingAt,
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

// Whether an edge that crosses another one comes back within a short distance.
const isBriefVisit = (
  edges: PlacedEdge[],
  start: number,
  line: PlacedEdge,
  maxDepth: number
) => {
  const { path, to } = edges[start]!
  const length = Math.hypot(line.to.x - line.from.x, line.to.y - line.from.y)
  const heightOf = (point: Point) => turnOf(line.from, line.to, point) / length
  const side = Math.sign(heightOf(to))
  const comesBack = (step: 1 | -1) => {
    const farSide = step > 0 ? side : -side
    let at = start
    for (;;) {
      const edge = edges[at]!
      const height = heightOf(step > 0 ? edge.to : edge.from) * farSide
      if (height <= 0 || height > maxDepth) {
        return height <= 0
      }
      const next = edges[at + step]
      if (next?.path === path) {
        at += step
      } else {
        at =
          step > 0
            ? edges.findIndex((other) => other.path === path)
            : edges.findLastIndex((other) => other.path === path)
      }
      if (at === start) {
        return true
      }
    }
  }
  return comesBack(1) || comesBack(-1)
}

const NEARBY = 0.01

// Whether the ink turns inside out where a contour crosses itself, as a twisted
// tail does. Where two of its strokes meet, the ink just overlaps.
const isTwisted = (edges: PlacedEdge[], a: PlacedEdge, b: PlacedEdge) => {
  const fromTurn = turnOf(b.from, b.to, a.from)
  const share = fromTurn / (fromTurn - turnOf(b.from, b.to, a.to))
  const [inA, inB] = [directionOf(a.from, a.to)!, directionOf(b.from, b.to)!]
  const aside = Math.hypot(inA.x + inB.x, inA.y + inB.y) / NEARBY
  const windings = [1, -1].map((side) =>
    windingAt(edges, {
      x:
        a.from.x +
        (a.to.x - a.from.x) * share +
        (side * (inA.y + inB.y)) / aside,
      y:
        a.from.y +
        (a.to.y - a.from.y) * share -
        (side * (inA.x + inB.x)) / aside,
    })
  )
  const area = [...areasOf(edges).values()].reduce((sum, part) => sum + part, 0)
  return windings.some((winding) => winding * area < 0)
}

// Rounding alone can twist a contour this far.
const MAX_TWIST = 1.5

// Strokes that touch may overlap a little, which does not show.
export const hasNewCrossing = (
  edges: PlacedEdge[],
  known: ReadonlySet<string>,
  maxOverlap: number
) =>
  findCrossings(edges, (first, second) => {
    const [a, b] = [edges[first]!, edges[second]!]
    if (known.has(crossingKeyOf(a, b))) {
      return false
    }
    const maxDepth =
      a.path === b.path && isTwisted(edges, a, b) ? MAX_TWIST : maxOverlap
    return (
      !isBriefVisit(edges, first, b, maxDepth) &&
      !isBriefVisit(edges, second, a, maxDepth)
    )
  }).size > 0

export const findCrossings = (
  edges: PlacedEdge[],
  counts: (first: number, second: number) => boolean = () => true
) => {
  const keys = new Set<string>()
  const boxes = edges.map((edge, index) => ({
    ...edge,
    index,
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
        turnOf(b.from, b.to, a.from) * turnOf(b.from, b.to, a.to) < -EPSILON &&
        counts(a.index, b.index)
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
