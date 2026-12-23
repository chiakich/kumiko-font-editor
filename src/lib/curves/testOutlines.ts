import type { PathData, PathNode, PathSegmentType } from '@/domain'
import { pointAt, type Point } from '@/lib/curves/bezier'
import { listCurves, readContour } from '@/lib/curves/contour'

let nextId = 0
const id = () => `t${(nextId += 1)}`

export const on = (
  x: number,
  y: number,
  segmentType: PathSegmentType = 'line',
  smooth?: boolean
): PathNode => ({ id: id(), kind: 'oncurve', x, y, segmentType, smooth })
export const curve = (x: number, y: number) => on(x, y, 'cubic')
export const quad = (x: number, y: number) => on(x, y, 'quadratic')
export const off = (x: number, y: number): PathNode => ({
  id: id(),
  kind: 'offcurve',
  x,
  y,
})
export const makePath = (
  nodes: PathNode[],
  closed = true,
  pathId = id()
): PathData => ({ id: pathId, closed, nodes })

export const listPoints = ({ nodes }: PathData) =>
  nodes.map(({ x, y }) => [x, y])

const trace = (path: PathData, steps: number): Point[] => {
  const contour = readContour(path)!
  const points = contour.segments.flatMap((_, index) =>
    listCurves(contour, index).flatMap((piece) =>
      Array.from({ length: steps }, (_, step) => pointAt(piece, step / steps))
    )
  )
  const end = path.closed ? points[0]! : contour.knots.at(-1)!
  return [...points, end]
}

const farthest = (points: Point[], line: Point[]) =>
  Math.max(
    ...points.map((point) =>
      Math.min(
        ...line.slice(1).map((to, index) => {
          const from = line[index]!
          const span = { x: to.x - from.x, y: to.y - from.y }
          const size = span.x ** 2 + span.y ** 2
          const at = size
            ? ((point.x - from.x) * span.x + (point.y - from.y) * span.y) / size
            : 0
          const t = Math.min(1, Math.max(0, at))
          return Math.hypot(
            from.x + span.x * t - point.x,
            from.y + span.y * t - point.y
          )
        })
      )
    )
  )

// The largest distance between two outlines, measured from both sides.
export const measureChange = (before: PathData, after: PathData) =>
  Math.max(
    farthest(trace(before, 20), trace(after, 60)),
    farthest(trace(after, 20), trace(before, 60))
  )
