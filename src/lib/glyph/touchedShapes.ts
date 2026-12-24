import type { PathData } from '@/domain'
import { findHoleOwners, type Rect } from '@/lib/components/componentAssembly'
import { tracePoints, type Point } from '@/lib/curves/bezier'
import { listCurves, readContour } from '@/lib/curves/contour'

const CURVE_STEPS = 12

const outlines = new WeakMap<PathData, Point[]>()

// For paths out of the store, which never change.
const trace = (path: PathData): Point[] => {
  const known = outlines.get(path)
  if (known) return known
  const contour = readContour(path)
  const points = contour
    ? contour.segments.flatMap((_, index) =>
        listCurves(contour, index).flatMap((curve) =>
          tracePoints(curve, CURVE_STEPS)
        )
      )
    : path.nodes
  outlines.set(path, points)
  return points
}

// Cuts the line off at each side of the box and sees whether some is left.
const crosses = (from: Point, to: Point, rect: Rect) => {
  let [start, end] = [0, 1]
  for (const [at, by, min, max] of [
    [from.x, to.x - from.x, rect.xMin, rect.xMax],
    [from.y, to.y - from.y, rect.yMin, rect.yMax],
  ] as const) {
    if (by === 0) {
      if (at < min || at > max) return false
      continue
    }
    const [one, other] = [(min - at) / by, (max - at) / by]
    start = Math.max(start, Math.min(one, other))
    end = Math.min(end, Math.max(one, other))
  }
  return start <= end
}

const isInside = (points: Point[], { x, y }: Point) => {
  let isIn = false
  points.forEach((point, index) => {
    const next = points[(index + 1) % points.length]!
    if (
      point.y > y !== next.y > y &&
      x < point.x + ((y - point.y) / (next.y - point.y)) * (next.x - point.x)
    ) {
      isIn = !isIn
    }
  })
  return isIn
}

const isTouched = (shape: PathData[], rect: Rect) => {
  const corner = { x: rect.xMin, y: rect.yMin }
  return (
    shape.some((path) => {
      const points = trace(path)
      return points.some((point, index) =>
        crosses(point, points[index + 1] ?? point, rect)
      )
    }) ||
    // Without an edge in it, the box is all in the ink or all out of it.
    shape.filter((path) => path.closed && isInside(trace(path), corner))
      .length %
      2 ===
      1
  )
}

// An outline and its holes are touched together, but not from within a hole.
export const listTouchedShapes = (paths: PathData[], rect: Rect) => {
  const owners = findHoleOwners(paths.filter(({ closed }) => closed))
  const shapes = new Map<PathData, PathData[]>()
  for (const path of paths) {
    if (path.nodes.length === 0) continue
    const outline = owners.get(path) ?? path
    shapes.set(outline, [...(shapes.get(outline) ?? []), path])
  }
  return [...shapes.values()].filter((shape) => isTouched(shape, rect))
}
