import type { Point } from '@/lib/curves/bezier'
import {
  findFollowingCurves,
  followMove,
  type FollowingCurve,
  type OutlinePoint,
} from '@/lib/curves/followMove'

export interface OutlineContour {
  // Of this contour in this layer.
  key: string
  // The number that its first point has in the glyph.
  first: number
  points: OutlinePoint[]
  closed: boolean
}

interface PastMove {
  moved: string
  source: OutlinePoint[]
  by: Point
  result: Point[]
}

interface Part extends OutlineContour {
  curves: FollowingCurve[]
  isStrokeEnd: boolean
  past: Omit<PastMove, 'result'>
}

export interface ShapeKeeping {
  // The handles of the curves beside the moved points, by their number.
  place: (by: Point, isSwitched: boolean) => Map<number, Point>
  // Call it when that was saved.
  remember: (by: Point, isSwitched: boolean) => void
}

// Each move rounds the handles, so the next one of the same points starts from
// the outline before the first one.
const MAX_REMEMBERED = 30
const remembered = new Map<string, PastMove>()

const isSame = (points: Point[], others: Point[]) =>
  points.length === others.length &&
  points.every(
    ({ x, y }, index) => x === others[index]!.x && y === others[index]!.y
  )

const add = (point: Point, by: Point): Point => ({
  x: point.x + by.x,
  y: point.y + by.y,
})

const readPart = (
  contour: OutlineContour,
  isMoving: (index: number) => boolean,
  isChosen: (index: number) => boolean
): Part | null => {
  const { key, first, points } = contour
  const found = findFollowingCurves(contour, (index) => isMoving(first + index))
  // A handle that was selected goes where it is put.
  const curves = found.curves.filter(
    ({ handles }) => !isChosen(first + handles[0]!)
  )
  if (curves.length === 0) return null
  const moved = points
    .flatMap((_, index) => (isMoving(first + index) ? [index] : []))
    .join()
  const last = remembered.get(key)
  const past =
    last?.moved === moved && isSame(last.result, points)
      ? { moved, source: last.source, by: last.by }
      : { moved, source: points, by: { x: 0, y: 0 } }
  return {
    ...contour,
    curves,
    isStrokeEnd: found.isStrokeEnd && curves.length === found.curves.length,
    past,
  }
}

// The curves beside points that move. By itself this only acts where a whole
// end of a stroke moves, and it can be switched to the other way.
export const startShapeKeeping = (
  contours: OutlineContour[],
  isMoving: (index: number) => boolean,
  isChosen: (index: number) => boolean
): ShapeKeeping | null => {
  const parts = contours.flatMap(
    (contour) => readPart(contour, isMoving, isChosen) ?? []
  )
  if (parts.length === 0) return null
  const hasEnd = parts.some(({ isStrokeEnd }) => isStrokeEnd)
  const isKept = (part: Part, isSwitched: boolean) =>
    isSwitched ? !hasEnd : part.isStrokeEnd

  const placePart = (part: Part, by: Point, isSwitched: boolean) => {
    const { curves, first, past, points } = part
    const isFollowing = isKept(part, isSwitched)
    const placed = curves.flatMap((curve) =>
      isFollowing
        ? followMove(past.source, curve, add(past.by, by))
        : [...curve.handles, curve.behind ?? []].flat().map((index) => ({
            index,
            ...(isMoving(first + index)
              ? add(points[index]!, by)
              : { x: points[index]!.x, y: points[index]!.y }),
          }))
    )
    return placed.map(({ index, x, y }) => [first + index, { x, y }] as const)
  }

  return {
    place: (by, isSwitched) =>
      new Map(parts.flatMap((part) => placePart(part, by, isSwitched))),
    remember: (by, isSwitched) => {
      for (const part of parts) {
        const { first, key, past, points } = part
        remembered.delete(key)
        if (!isKept(part, isSwitched)) continue
        const placed = new Map(placePart(part, by, isSwitched))
        const result = points.map((point, index) => {
          const place =
            placed.get(first + index) ??
            (isMoving(first + index) ? add(point, by) : null)
          return place
            ? { x: Math.round(place.x), y: Math.round(place.y) }
            : { x: point.x, y: point.y }
        })
        remembered.set(key, { ...past, by: add(past.by, by), result })
        if (remembered.size > MAX_REMEMBERED) {
          remembered.delete(remembered.keys().next().value!)
        }
      }
    },
  }
}
