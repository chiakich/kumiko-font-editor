// Keeps the parts of an assembled character as far apart as the font does.

import type { PathData } from '@/domain'
import type { Rect } from '@/lib/components/componentAssembly'
import { lengthOf, type Side } from '@/lib/components/partPlacement'

interface Point {
  x: number
  y: number
}

interface Edge {
  from: Point
  to: Point
}

export interface SpacedPart {
  paths: PathData[]
  box: Rect
  isFixed: boolean
}

const turnOf = (a: Point, b: Point, c: Point) =>
  (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)

const isCrossing = (a: Edge, b: Edge) =>
  turnOf(a.from, a.to, b.from) * turnOf(a.from, a.to, b.to) < 0 &&
  turnOf(b.from, b.to, a.from) * turnOf(b.from, b.to, a.to) < 0

const distanceBetween = (point: Point, { from, to }: Edge) => {
  const x = to.x - from.x
  const y = to.y - from.y
  const along =
    ((point.x - from.x) * x + (point.y - from.y) * y) /
    Math.max(1, x * x + y * y)
  const share = Math.max(0, Math.min(1, along))
  return Math.hypot(point.x - from.x - share * x, point.y - from.y - share * y)
}

const edgesOf = (paths: PathData[]): Edge[] =>
  paths.flatMap(({ nodes }) =>
    nodes.map((from, index) => ({
      from,
      to: nodes[(index + 1) % nodes.length]!,
    }))
  )

// Traced outlines have thousands of points, which would take seconds.
const MAX_EDGE_PAIRS = 500_000

// Shortest distance between two outlines, zero once they cross.
export const measureGap = (left: PathData[], right: PathData[]) => {
  const edges = edgesOf(left)
  const others = edgesOf(right)
  let gap = Number.POSITIVE_INFINITY
  if (edges.length * others.length > MAX_EDGE_PAIRS) {
    return gap
  }
  for (const edge of edges) {
    for (const other of others) {
      if (isCrossing(edge, other)) {
        return 0
      }
      gap = Math.min(
        gap,
        distanceBetween(edge.from, other),
        distanceBetween(other.from, edge)
      )
    }
  }
  return gap
}

const MIN_CENTER_DISTANCE = 0.6
// A part as thin as 一 must not lose its stroke.
const MAX_PULL_SHARE = 0.05

// Null when one part encloses the other.
const findFacingSides = (part: Rect, other: Rect): [Side, Side] | null => {
  const shiftOf = (min: 'xMin' | 'yMin', max: 'xMax' | 'yMax') =>
    (other[min] + other[max] - part[min] - part[max]) /
    (lengthOf(part, min) + lengthOf(other, min))
  const x = shiftOf('xMin', 'xMax')
  const y = shiftOf('yMin', 'yMax')
  if (Math.max(Math.abs(x), Math.abs(y)) < MIN_CENTER_DISTANCE) {
    return null
  }
  if (Math.abs(x) > Math.abs(y)) {
    return x > 0 ? ['xMax', 'xMin'] : ['xMin', 'xMax']
  }
  return y > 0 ? ['yMax', 'yMin'] : ['yMin', 'yMax']
}

// New boxes for the parts that stand too close, by their index.
export const pullPartsApart = (parts: SpacedPart[], minGap: number) => {
  const boxes = new Map<number, Rect>()
  const pull = (index: number, side: Side, distance: number) => {
    const box = boxes.get(index) ?? { ...parts[index]!.box }
    const pulled = Math.min(distance, MAX_PULL_SHARE * lengthOf(box, side))
    box[side] += side.endsWith('Max') ? -pulled : pulled
    boxes.set(index, box)
  }
  parts.forEach((part, index) =>
    parts.slice(0, index).forEach((other, otherIndex) => {
      const sides = findFacingSides(part.box, other.box)
      if (!sides || (part.isFixed && other.isFixed)) {
        return
      }
      const short = minGap - measureGap(part.paths, other.paths)
      if (short < 1) {
        return
      }
      const [side, otherSide] = sides
      const length = lengthOf(part.box, side)
      // The larger part has more room to give.
      const share = part.isFixed
        ? 0
        : other.isFixed
          ? 1
          : length / (length + lengthOf(other.box, side))
      if (share > 0) {
        pull(index, side, share * short)
      }
      if (share < 1) {
        pull(otherIndex, otherSide, (1 - share) * short)
      }
    })
  )
  return boxes
}
