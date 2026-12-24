import type { PathData } from '@/domain'
import { packPaths } from '@/font/packPaths'
import { pointAt, type Point } from '@/lib/curves/bezier'
import { readInk, type Ink, type Shape } from '@/lib/measure/ink'
import { measureFromSide } from '@/lib/measure/measureInk'
import type { PositionedGlyph } from '@/sceneView'

// Coordinates are whole numbers, so less is no change by hand.
const CHANGE = 0.5
// Of a whole character that is moved, the longest tell enough.
const MAX_SIDES = 8

interface Side {
  contour: number
  segment: number
}

const listSegments = (shape: Shape, contour: number) => [
  ...(shape.iterContourSegments?.(contour) ?? []),
]

const hasChanged = (now: Point[], before: Point[]) =>
  now.length !== before.length ||
  now.some(
    ({ x, y }, index) => x !== before[index]!.x || y !== before[index]!.y
  )

// Moved as a whole, over other strokes perhaps, it is as thick as before.
const isOnlyMoved = (
  now: Array<{ points: Point[] }>,
  before: Array<{ points: Point[] }>
) => {
  const shifts = now.flatMap(({ points }, segment) =>
    points.map(({ x, y }, index) => {
      const old = before[segment]!.points[index]
      return old ? { x: x - old.x, y: y - old.y } : { x: NaN, y: NaN }
    })
  )
  return shifts.every(
    ({ x, y }) =>
      Math.abs(x - shifts[0]!.x) < CHANGE && Math.abs(y - shifts[0]!.y) < CHANGE
  )
}

const measureSegment = (ink: Ink, points: Point[]) => {
  const [from, to] = [points[0]!, points.at(-1)!]
  if (points.length === 2) return measureFromSide(ink, from, to)
  const [near, far] = [pointAt(points, 0.45), pointAt(points, 0.55)]
  return measureFromSide(ink, near, far)
}

// The stroke whose thickness a drag changes, and the same one until it ends.
export const createDragReader = () => {
  let paths: PathData[] | null = null
  let start: { shape: Shape; ink: Ink } | null = null
  let side: Side | null = null

  const findChangedSide = (
    { glyph, strokes }: PositionedGlyph,
    ink: Ink
  ): Side | null => {
    const written = new Set(strokes?.map(({ contourIndex }) => contourIndex))
    const moved: Array<Side & { now: Point[]; old: Point[]; length: number }> =
      []
    for (let contour = 0; contour < glyph.path.numContours; contour += 1) {
      const before = listSegments(start!.shape, contour)
      const now = listSegments(glyph.path, contour)
      // A written stroke keeps its weight.
      if (written.has(contour) || before.length !== now.length) continue
      if (isOnlyMoved(now, before)) continue
      now.forEach(({ points }, segment) => {
        const old = before[segment]!.points
        const [from, to] = [points[0]!, points.at(-1)!]
        const length = Math.hypot(to.x - from.x, to.y - from.y)
        if (length > 0 && hasChanged(points, old)) {
          moved.push({ contour, segment, now: points, old, length })
        }
      })
    }
    return (
      moved
        .sort((a, b) => b.length - a.length)
        .slice(0, MAX_SIDES)
        .find(({ now, old }) => {
          const size = measureSegment(ink, now)?.size
          const oldSize = measureSegment(start!.ink, old)?.size
          return size && oldSize && Math.abs(size - oldSize) >= CHANGE
        }) ?? null
    )
  }

  return {
    end: () => {
      paths = null
      side = null
    },
    read: (
      shown: PositionedGlyph,
      original: PathData[],
      components: Shape[],
      ink: Ink
    ) => {
      if (paths !== original) {
        paths = original
        const shape = packPaths(original)
        start = { shape, ink: readInk([shape, ...components]) }
        side = null
      }
      if (start!.shape.numContours !== shown.glyph.path.numContours) return null
      side ??= findChangedSide(shown, ink)
      const points =
        side && listSegments(shown.glyph.path, side.contour)[side.segment]
      return points ? measureSegment(ink, points.points) : null
    },
  }
}
