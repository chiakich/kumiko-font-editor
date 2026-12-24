// The same stroke in another master. A master that is not on screen can lose
// a stroke here, so what is not clearly the same is not matched.

import type { PathData } from '@/domain'
import { distance, type Point } from '@/lib/curves/bezier'
import { getArea, readStroke } from '@/lib/strokes/stroke'
import { listLinePoints } from '@/lib/strokes/strokeLine'

export interface StrokeLayer {
  paths: PathData[]
  // Masters can be wider than each other.
  width: number
}

const SAMPLES = 24
// How far apart two strokes may run in one and the same place. Lines of dense
// characters are little more than 50 units from each other.
const NEAR = { sameId: 50, otherId: 30 }
// Such an id is never given twice, so one path is a copy of the other. Paths
// out of a file are only numbered.
export const DRAWN_ID = /^path_[a-z0-9]{5,}$/
const NEAR_COPY = 200

interface Traced {
  path: PathData
  points: Point[]
  length: number
  isClockwise: boolean
}

const traceStrokes = ({ paths }: StrokeLayer, scale = 1): Traced[] =>
  paths.flatMap((path) => {
    const stroke = readStroke(path)
    if (!stroke) return []
    const { points, length } = listLinePoints(stroke.line, SAMPLES)
    return [
      {
        path,
        points: points.map(({ x, y }) => ({ x: x * scale, y })),
        length,
        isClockwise: getArea(path.nodes) < 0,
      },
    ]
  })

const measureGap = (one: Traced, other: Traced) =>
  one.isClockwise === other.isClockwise
    ? Math.max(
        ...one.points.map((point, at) => distance(point, other.points[at]!))
      )
    : Infinity

const isCopy = (one: Traced, other: Traced) =>
  one.path.id === other.path.id && DRAWN_ID.test(one.path.id)

const getReach = (one: Traced, other: Traced) => {
  const length = Math.min(one.length, other.length)
  if (isCopy(one, other)) return Math.min(NEAR_COPY, length / 2)
  return one.path.id === other.path.id
    ? Math.min(NEAR.sameId, length / 3)
    : Math.min(NEAR.otherId, length / 5)
}

// No stroke is the twin of two others.
export const findTwins = (
  own: StrokeLayer,
  other: StrokeLayer
): Map<string, PathData> => {
  const scale = own.width > 0 && other.width > 0 ? own.width / other.width : 1
  const rows = traceStrokes(own)
  const columns = traceStrokes(other, scale)
  const gaps = rows.map((row) =>
    columns.map((column) => measureGap(row, column))
  )
  // A stroke moved far away from its copy may have a second one.
  const isNearCopy = (row: Traced, column: Traced, at: number, to: number) =>
    isCopy(row, column) && gaps[at]![to]! <= getReach(row, column)
  const twins = new Map<string, PathData>()
  rows.forEach((row, at) => {
    columns.forEach((column, to) => {
      const gap = gaps[at]![to]!
      if (gap > getReach(row, column)) return
      const isBest =
        isCopy(row, column) ||
        (gaps[at]!.every((rival, index) => index === to || rival > gap * 2) &&
          gaps.every((line, index) => index === at || line[to]! > gap * 2) &&
          !columns.some((other, index) => isNearCopy(row, other, at, index)) &&
          !rows.some((other, index) => isNearCopy(other, column, index, to)))
      if (isBest) twins.set(row.path.id, column.path)
    })
  })
  return twins
}

const boxOf = ({ nodes }: PathData) => {
  const xs = nodes.map(({ x }) => x)
  const ys = nodes.map(({ y }) => y)
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

// A contour that a new stroke would come to lie on, such as one that was made
// from it and then changed by hand.
export const findCovered = (stroke: PathData, paths: PathData[]) => {
  const box = boxOf(stroke)
  return paths.find((path) => {
    if (!path.closed || path.nodes.length === 0 || readStroke(path)) {
      return false
    }
    if (path.stroke && path.id === stroke.id) return true
    const other = boxOf(path)
    return box.every((edge, at) => Math.abs(edge - other[at]!) < NEAR.otherId)
  })
}
