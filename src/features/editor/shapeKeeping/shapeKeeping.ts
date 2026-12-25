import type { PathData } from '@/domain'
import { makeInkTest, type HasInk } from '@/lib/corners/ink'
import { roundPoint, subtract, type Point } from '@/lib/curves/bezier'
import {
  findFollowingCurves,
  followMove,
  type FollowingCurve,
  type OutlinePoint,
} from '@/lib/curves/followMove'

export interface OutlineContour {
  // Of this contour in this layer.
  key: string
  // Its place among the paths.
  pathIndex: number
  // The number that its first point has in the glyph.
  first: number
  points: OutlinePoint[]
  closed: boolean
}

export interface MovedOutline {
  contours: OutlineContour[]
  // All of the glyph, only needed where a part looks like an end.
  listPaths: () => PathData[]
  isMoving: (index: number) => boolean
  // By the user, and not only because the point beside it is.
  isChosen: (index: number) => boolean
}

interface Origin {
  source: OutlinePoint[]
  curves: FollowingCurve[]
  isStrokeEnd: boolean
}

interface Part extends OutlineContour {
  moved: string
  origin: Origin
  // Those that are not left to the user.
  curves: FollowingCurve[]
  isStrokeEnd: boolean
}

export interface ShapeKeeping {
  isOnlyEnds: boolean
  // The handles of the curves beside the moved points, by their number.
  place: (by: Point, isSwitched: boolean) => Map<number, Point>
  // Call it before that is saved.
  remember: (by: Point, isSwitched: boolean) => void
}

// Each move rounds the points, so the next one of the same points starts from
// the outline before the first one and does not judge it anew. Undo gets back
// to any outline in between.
const MAX_REMEMBERED = 100
const origins = new Map<string, Origin>()

const keyOf = (key: string, moved: string, points: OutlinePoint[]) => {
  const places = points.map(
    ({ x, y, isHandle, smooth }) =>
      `${x},${y}${isHandle ? 'h' : smooth ? 's' : ''}`
  )
  return `${key}|${moved}|${places.join(' ')}`
}

const rememberOrigin = (key: string, origin: Origin) => {
  origins.delete(key)
  origins.set(key, origin)
  if (origins.size > MAX_REMEMBERED) {
    origins.delete(origins.keys().next().value!)
  }
}

const add = (point: Point, by: Point): Point => ({
  x: point.x + by.x,
  y: point.y + by.y,
})

// Points are saved in whole units, and on an almost straight side a small part
// of one already sends the handle far along it.
const totalOf = (from: Point, at: Point, by: Point) =>
  subtract(roundPoint(add(at, by)), roundPoint(from))

const makeInkReader = (listPaths: () => PathData[]) => {
  let paths: PathData[] | undefined
  const readPaths = () =>
    (paths ??= listPaths().map((path) => ({ ...path, closed: true })))
  let hasInk: HasInk | undefined
  return (pathIndex: number) => {
    let isWithin: HasInk | undefined
    return {
      hasInk: (point: Point) => (hasInk ??= makeInkTest(readPaths()))(point),
      isWithin: (point: Point) =>
        (isWithin ??= makeInkTest([readPaths()[pathIndex]!]))(point),
    }
  }
}

const readParts = ({
  contours,
  listPaths,
  isMoving,
  isChosen,
}: MovedOutline): Part[] => {
  const readInk = makeInkReader(listPaths)
  return contours.flatMap((contour) => {
    const { closed, first, key, pathIndex, points } = contour
    const isMoved = (index: number) => isMoving(first + index)
    const moved = points
      .flatMap((_, index) => (isMoved(index) ? [index] : []))
      .join()
    const origin = origins.get(keyOf(key, moved, points)) ?? {
      ...findFollowingCurves(
        { points, closed, ...readInk(pathIndex) },
        isMoved
      ),
      source: points,
    }
    // A handle that was selected goes where it is put.
    const curves = origin.curves.filter(
      ({ handles }) => !isChosen(first + handles[0]!)
    )
    if (curves.length === 0) return []
    return [
      {
        ...contour,
        origin,
        curves,
        isStrokeEnd:
          origin.isStrokeEnd && curves.length === origin.curves.length,
        moved,
      },
    ]
  })
}

// The curves beside points that move. By itself this only acts where a whole
// end of a stroke moves, and it can be switched to the other way.
export const startShapeKeeping = (
  outline: MovedOutline
): ShapeKeeping | null => {
  const parts = readParts(outline)
  if (parts.length === 0) return null
  const { contours, isMoving } = outline
  const hasEnd = parts.some(({ isStrokeEnd }) => isStrokeEnd)
  const isKept = (part: Part, isSwitched: boolean) =>
    isSwitched ? !hasEnd : part.isStrokeEnd

  const placePart = (part: Part, by: Point, isSwitched: boolean) => {
    const { curves, first, origin, points } = part
    const isFollowing = isKept(part, isSwitched)
    const placed = curves.flatMap((curve) =>
      isFollowing
        ? followMove(
            origin.source,
            curve,
            totalOf(origin.source[curve.moves]!, points[curve.moves]!, by)
          )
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
    isOnlyEnds:
      parts.length === contours.length &&
      parts.every(({ isStrokeEnd }) => isStrokeEnd),
    place: (by, isSwitched) =>
      new Map(parts.flatMap((part) => placePart(part, by, isSwitched))),
    remember: (by, isSwitched) => {
      for (const part of parts) {
        const { first, isStrokeEnd, key, moved, origin, points } = part
        const isFollowing = isKept(part, isSwitched)
        if (!isFollowing && !isStrokeEnd) continue
        const placed = new Map(placePart(part, by, isSwitched))
        const result = points.map((point, index) => {
          const place =
            placed.get(first + index) ??
            (isMoving(first + index) ? add(point, by) : null)
          // Only what is saved gets rounded.
          return place ? { ...point, ...roundPoint(place) } : point
        })
        // Moved without its curves, it starts anew but is an end as before.
        const next = isFollowing ? origin : { ...origin, source: result }
        rememberOrigin(keyOf(key, moved, points), origin)
        rememberOrigin(keyOf(key, moved, result), next)
      }
    },
  }
}
