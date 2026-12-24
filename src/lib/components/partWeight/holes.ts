import type { PathData } from '@/domain'
import {
  type Edge,
  readOutline,
  windingAt,
} from '@/lib/components/partScaling/outline'

interface Contour {
  id: string
  edges: Edge[]
  // Tells the direction by its sign.
  area: number
}

const readContour = (path: PathData): Contour => {
  const { edges } = readOutline([path])
  const doubleArea = edges.reduce(
    (sum, { from, to }) => sum + from.x * to.y - to.x * from.y,
    0
  )
  return { id: path.id, edges, area: doubleArea / 2 }
}

const isInside = (inner: Contour, outer: Contour) =>
  inner.edges.every(({ from }) => windingAt(outer.edges, from) !== 0)

// Adds the holes of the given contours, or the contours around given holes.
// Strokes that only cross are not taken along.
export const withHoles = (paths: PathData[], pathIds: Set<string>) => {
  if (paths.every(({ id }) => pathIds.has(id))) return pathIds
  const contours = paths
    .filter(({ closed }) => closed)
    .map(readContour)
    .sort((left, right) => Math.abs(right.area) - Math.abs(left.area))
  const outsideOf = new Map<string, string>()
  contours.forEach((contour, index) => {
    const around = contours
      .slice(0, index)
      .findLast((other) => isInside(contour, other))
    const isHole =
      around && !outsideOf.has(around.id) && around.area * contour.area < 0
    if (isHole) outsideOf.set(contour.id, around.id)
  })
  const shapeOf = (id: string) => outsideOf.get(id) ?? id
  const shapes = new Set([...pathIds].map(shapeOf))
  return new Set(
    paths.flatMap(({ id }) => (shapes.has(shapeOf(id)) ? [id] : []))
  )
}
