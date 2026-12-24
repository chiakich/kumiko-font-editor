import type { PathData } from '@/domain'
import { packPaths } from '@/font/packPaths'
import { pointAt, type Point } from '@/lib/curves/bezier'
import {
  readContour,
  readInk,
  type Ink,
  type InkContour,
  type Shape,
} from '@/lib/measure/ink'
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

// Runs in every frame of a drag, so it only compares numbers. A contour moved as
// a whole, over other strokes perhaps, is as thick as before.
const compareContours = (
  { coordinates, contourInfo }: PositionedGlyph['glyph']['path'],
  original: PathData[]
) => {
  if (!coordinates || !contourInfo) return null
  const moved: number[] = []
  const reshaped: number[] = []
  let at = 0
  for (const [contour, { nodes }] of original.entries()) {
    if (contourInfo[contour]?.endPoint !== at + nodes.length - 1) return null
    let isMoved = false
    let isReshaped = false
    let first: Point | null = null
    for (const node of nodes) {
      const x = coordinates[at * 2]! - node.x
      const y = coordinates[at * 2 + 1]! - node.y
      first ??= { x, y }
      isMoved ||= x !== 0 || y !== 0
      isReshaped ||=
        Math.abs(x - first.x) >= CHANGE || Math.abs(y - first.y) >= CHANGE
      at += 1
    }
    if (isMoved) moved.push(contour)
    if (isReshaped) reshaped.push(contour)
  }
  return contourInfo.length === original.length ? { moved, reshaped } : null
}

const measureSegment = (ink: Ink, points: Point[]) => {
  const [from, to] = [points[0]!, points.at(-1)!]
  if (points.length === 2) return measureFromSide(ink, from, to)
  const [near, far] = [pointAt(points, 0.45), pointAt(points, 0.55)]
  return measureFromSide(ink, near, far)
}

// What stays the same while a drag goes on.
const readStart = (paths: PathData[], components: Shape[]) => {
  const shape = packPaths(paths)
  const contours = paths.map((_, index) => readContour(shape, index, 0))
  const others = readInk(components, 1)
  const inkWith = (own: Array<InkContour | null>): Ink => [
    ...own.filter((contour) => contour !== null),
    ...others,
  ]
  const ink = inkWith(contours)
  const segments = new Map<number, Array<{ points: Point[] }>>()
  const sizes = new Map<Point[], number | undefined>()
  return {
    paths,
    components,
    contours,
    inkWith,
    segmentsOf: (contour: number) => {
      const known = segments.get(contour) ?? listSegments(shape, contour)
      segments.set(contour, known)
      return known
    },
    sizeOf: (points: Point[]) => {
      if (!sizes.has(points)) {
        sizes.set(points, measureSegment(ink, points)?.size)
      }
      return sizes.get(points)
    },
  }
}

type Start = ReturnType<typeof readStart>

const findChangedSide = (
  path: Shape,
  start: Start,
  contours: number[],
  ink: Ink
): Side | null => {
  const moved = contours.flatMap((contour) => {
    const before = start.segmentsOf(contour)
    const now = listSegments(path, contour)
    if (before.length !== now.length) return []
    return now.flatMap(({ points }, segment) => {
      const old = before[segment]!.points
      const [from, to] = [points[0]!, points.at(-1)!]
      const length = Math.hypot(to.x - from.x, to.y - from.y)
      return length > 0 && hasChanged(points, old)
        ? { contour, segment, now: points, old, length }
        : []
    })
  })
  return (
    moved
      .sort((a, b) => b.length - a.length)
      .slice(0, MAX_SIDES)
      .find(({ now, old }) => {
        const size = measureSegment(ink, now)?.size
        const oldSize = size && start.sizeOf(old)
        return size && oldSize && Math.abs(size - oldSize) >= CHANGE
      }) ?? null
  )
}

// The stroke whose thickness a drag changes, and the same one until it ends.
export const createDragReader = () => {
  let start: Start | null = null
  let side: Side | null = null

  return {
    end: () => {
      side = null
    },
    // Null while no stroke gets thicker or thinner, as in most drags.
    read: (
      { glyph: { path }, strokes }: PositionedGlyph,
      original: PathData[],
      readComponents: () => Shape[]
    ) => {
      const changes = compareContours(path, original)
      if (!changes) return null
      if (start?.paths !== original) side = null
      // A written stroke keeps its weight.
      const written = new Set(strokes?.map(({ contourIndex }) => contourIndex))
      const reshaped = changes.reshaped.filter((index) => !written.has(index))
      if (!side && reshaped.length === 0) return null

      const components = readComponents()
      if (start?.paths !== original || start.components !== components) {
        start = readStart(original, components)
      }
      const contours = [...start.contours]
      for (const contour of changes.moved) {
        contours[contour] = readContour(path, contour, 0)
      }
      const ink = start.inkWith(contours)
      side ??= findChangedSide(path, start, reshaped, ink)
      const points = side && listSegments(path, side.contour)[side.segment]
      const stroke = points && measureSegment(ink, points.points)
      return stroke ? { ink, stroke } : null
    },
  }
}
