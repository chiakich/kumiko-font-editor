import type { PathData, PathNode } from '@/domain'
import { isOnCurveNode } from '@/domain/glyphGeometry'
import {
  cross,
  distance,
  mix,
  subtract,
  tracePoints,
  type Point,
} from '@/lib/curves/bezier'
import {
  listCurves,
  nextKnot,
  readContour,
  type Contour,
} from '@/lib/curves/contour'
import { getStroke } from '@/lib/strokes/stroke'

export const SAME_PLACE = 0.01
const CURVE_STEPS = 8

export interface Box {
  xMin: number
  xMax: number
  yMin: number
  yMax: number
}

export interface Shape {
  path: PathData
  pathIndex: number
  contour: Contour
  // Made from a centre line, so its points are not drawn by hand.
  isStroke: boolean
  polygon: Point[]
  box: Box
  area: number
}

export const isSamePlace = (one: Point, other: Point) =>
  distance(one, other) <= SAME_PLACE

export const isWithoutLength = (contour: Contour, index: number) =>
  [...contour.segments[index]!.handles, nextKnot(contour, index)].every(
    (point) => isSamePlace(contour.knots[index]!, point)
  )

export const getBox = (points: Point[]): Box => {
  const box = {
    xMin: Infinity,
    xMax: -Infinity,
    yMin: Infinity,
    yMax: -Infinity,
  }
  for (const { x, y } of points) {
    box.xMin = Math.min(box.xMin, x)
    box.xMax = Math.max(box.xMax, x)
    box.yMin = Math.min(box.yMin, y)
    box.yMax = Math.max(box.yMax, y)
  }
  return box
}

export const holdsBox = (outer: Box, inner: Box) =>
  outer.xMin <= inner.xMin &&
  outer.xMax >= inner.xMax &&
  outer.yMin <= inner.yMin &&
  outer.yMax >= inner.yMax

export const getPolygonArea = (points: Point[]) =>
  points.reduce(
    (sum, point, index) =>
      sum + cross(point, points[(index + 1) % points.length]!),
    0
  ) / 2

export const windingAt = (point: Point, { polygon, box }: Shape) => {
  if (
    point.x < box.xMin ||
    point.x > box.xMax ||
    point.y < box.yMin ||
    point.y > box.yMax
  ) {
    return 0
  }
  let winding = 0
  polygon.forEach((from, index) => {
    const to = polygon[(index + 1) % polygon.length]!
    if (from.y <= point.y === to.y <= point.y) return
    const side = cross(subtract(to, from), subtract(point, from))
    if (to.y > from.y && side > 0) winding += 1
    if (to.y < from.y && side < 0) winding -= 1
  })
  return winding
}

// Files from OpenType fonts say the first point again where a contour ends.
export const withoutRepeatedStart = (path: PathData): PathData => {
  const { nodes, closed } = path
  const [first] = nodes
  const last = nodes.at(-1)
  if (
    !closed ||
    nodes.length < 3 ||
    !isOnCurveNode(first) ||
    !isOnCurveNode(last) ||
    !isSamePlace(first, last)
  ) {
    return path
  }
  const start: PathNode = { ...first, segmentType: last.segmentType }
  return { ...path, nodes: [start, ...nodes.slice(1, -1)] }
}

export const readShape = (path: PathData, pathIndex: number): Shape | null => {
  const contour = path.closed ? readContour(withoutRepeatedStart(path)) : null
  if (!contour) return null
  const polygon = contour.segments.flatMap((_, index) =>
    listCurves(contour, index).flatMap((curve) =>
      tracePoints(curve, CURVE_STEPS).slice(0, -1)
    )
  )
  return {
    path,
    pathIndex,
    contour,
    isStroke: getStroke(path) !== null,
    polygon,
    box: getBox(polygon),
    area: getPolygonArea(polygon),
  }
}

export const walkAlong = ({ polygon }: Shape, stride: number) =>
  polygon.flatMap((from, index) => {
    const to = polygon[(index + 1) % polygon.length]!
    const steps = Math.max(1, Math.ceil(distance(from, to) / stride))
    return Array.from({ length: steps }, (_, step) =>
      mix(from, to, step / steps)
    )
  })
