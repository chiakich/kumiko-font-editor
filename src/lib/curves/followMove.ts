import {
  cross,
  directionOf,
  distance,
  dot,
  mix,
  roundHandle,
  roundPoint,
  type HandleAnchor,
  subtract,
  tracePoints,
  turnBetween,
  type Point,
} from '@/lib/curves/bezier'

export interface OutlinePoint extends Point {
  isHandle: boolean
  // Of a handle.
  isQuadratic?: boolean
  smooth?: boolean
}

export interface MovedContour {
  points: OutlinePoint[]
  closed: boolean
  // In the whole glyph.
  hasInk: (point: Point) => boolean
  // In this contour, which can be a hole.
  isWithin: (point: Point) => boolean
}

// A curve with one end that moves. Handles count from the end that stays.
export interface FollowingCurve {
  stays: number
  handles: number[]
  moves: number
  // The handle at the end that stays is in line with what lies behind it.
  isSmoothFar: boolean
  // The handle there stays in line with what lies behind the moved point.
  isSmooth: boolean
  // A handle behind it that can turn with the curve.
  behind?: number
}

export interface PlacedHandle extends Point {
  index: number
}

const MAX_SMOOTH_TURN = 3
const MAX_END_TURN = 40
const PROBE_SHARE = 0.25
const PROBE_STEPS = 24
// A size below this share of the curve says little about how to stretch it.
const SMALL_SHARE = 0.12
const MIN_STRETCH = 0.5
const MAX_STRETCH = 2
const MAX_GIVE = 0.1
// Nobody wants to straighten a handle again after each move.
const UNITS_PER_DEGREE = 1

const placeHandle = (handle: Point, anchors: HandleAnchor[]) =>
  roundHandle(handle, anchors, UNITS_PER_DEGREE)

const step = (
  { points, closed }: MovedContour,
  index: number,
  by: 1 | -1
): number | null => {
  const next = index + by
  if (next >= 0 && next < points.length) return next
  return closed ? (next + points.length) % points.length : null
}

const isSmoothAt = (contour: MovedContour, index: number) => {
  const { points } = contour
  if (points[index]!.smooth) return true
  const [before, after] = ([-1, 1] as const).map((by) => {
    const next = step(contour, index, by)
    return next === null ? null : directionOf(points[index]!, points[next]!)
  })
  return Boolean(
    before &&
    after &&
    turnBetween({ x: -before.x, y: -before.y }, after) < MAX_SMOOTH_TURN
  )
}

interface Side {
  handles: number[]
  // Null at the end of an open contour.
  stays: number | null
}

const readSide = (contour: MovedContour, from: number, by: 1 | -1): Side => {
  const handles: number[] = []
  let index = step(contour, from, by)
  while (index !== null && contour.points[index]!.isHandle && index !== from) {
    handles.unshift(index)
    index = step(contour, index, by)
  }
  return { handles, stays: index }
}

export const findFollowingCurves = (
  contour: MovedContour,
  isMoved: (index: number) => boolean
): { curves: FollowingCurve[]; isStrokeEnd: boolean } => {
  const { points } = contour
  const curves: FollowingCurve[] = []
  let borders = 0
  points.forEach((point, moves) => {
    if (point.isHandle || !isMoved(moves)) return
    for (const by of [-1, 1] as const) {
      const { handles, stays } = readSide(contour, moves, by)
      if (stays === null || isMoved(stays)) continue
      borders += 1
      if (handles.length > 0) {
        const isSmooth = isSmoothAt(contour, moves)
        const other = readSide(contour, moves, by === 1 ? -1 : 1)
        // A single handle also belongs to the point beyond it.
        const canTurn =
          isSmooth &&
          other.stays !== null &&
          isMoved(other.stays) &&
          other.handles.length > 1
        curves.push({
          stays,
          handles,
          moves,
          isSmoothFar: isSmoothAt(contour, stays),
          isSmooth,
          ...(canTurn && { behind: other.handles.at(-1)! }),
        })
      }
    }
  })
  return {
    curves,
    isStrokeEnd:
      borders === 2 &&
      curves.length === 2 &&
      hasEndShape(points, curves) &&
      hasInkBehind(contour, curves, isMoved),
  }
}

// Both sides of a stroke leave its end the same way, close to each other.
const hasEndShape = (points: OutlinePoint[], curves: FollowingCurve[]) => {
  const [one, other] = curves.map(({ stays, handles, moves }) => {
    const [from, to] = [points[moves]!, points[stays]!]
    const near =
      handles.findLast((index) => distance(points[index]!, from) > 0) ?? stays
    return {
      from,
      length: distance(from, to),
      leaves: directionOf(from, points[near]!),
      whole: directionOf(from, to),
    }
  })
  return (
    turnBetween(one!.leaves, other!.leaves) <= MAX_END_TURN &&
    turnBetween(one!.whole, other!.whole) <= MAX_END_TURN &&
    distance(one!.from, other!.from) <= Math.min(one!.length, other!.length)
  )
}

const listSidePoints = (
  points: OutlinePoint[],
  { handles, moves, stays }: FollowingCurve
) => {
  const places = [moves, ...handles.toReversed(), stays].map(
    (index) => points[index]!
  )
  const isCubic = handles.length === 2 && !points[handles[0]!]!.isQuadratic
  if (isCubic) return tracePoints(places, PROBE_STEPS)
  let from: Point = places[0]!
  return places.slice(1, -1).flatMap((handle, index) => {
    const next = places[index + 2]!
    const to = index === handles.length - 1 ? next : mix(handle, next, 0.5)
    const curve = [from, handle, to]
    from = to
    return tracePoints(curve, PROBE_STEPS)
  })
}

// The gap where two strokes part looks the same but has no ink between its
// sides, and in a hole it is the other way round.
const hasInkBehind = (
  { hasInk, isWithin, points }: MovedContour,
  curves: FollowingCurve[],
  isMoved: (index: number) => boolean
) => {
  const back =
    PROBE_SHARE *
    Math.min(
      ...curves.map(({ moves, stays }) =>
        distance(points[moves]!, points[stays]!)
      )
    )
  const [one, other] = curves.map((curve) => {
    const side = listSidePoints(points, curve)
    return side.find((point) => distance(point, side[0]!) >= back)!
  })
  const behind = mix(one!, other!, 0.5)
  if (!hasInk(behind)) return false
  if (isWithin(behind)) return true
  // The ink can also be that of another contour, over the gap.
  const [from, to] = curves.map(({ moves }) => points[moves]!)
  const end = mix(from!, to!, 0.5)
  const outward = directionOf(behind, end)
  if (!outward) return false
  const reach = Math.max(
    ...points.flatMap((point, index) =>
      isMoved(index) ? [dot(subtract(point, end), outward)] : []
    )
  )
  return !hasInk({
    x: end.x + outward.x * (reach + 1),
    y: end.y + outward.y * (reach + 1),
  })
}

const limit = (value: number) =>
  Math.min(MAX_STRETCH, Math.max(MIN_STRETCH, value))

// Where the lines of both cross, or straight across onto the only one.
const meet = (place: Point, anchors: HandleAnchor[]) => {
  const [one, other] = anchors
  if (!one) return place
  const { direction, point } = one
  const turn = other ? cross(direction, other.direction) : 0
  if (other && Math.abs(turn) < 1e-6) return place
  const length = other
    ? cross(subtract(other.point, point), other.direction) / turn
    : dot(subtract(place, point), direction)
  return {
    x: point.x + direction.x * length,
    y: point.y + direction.y * length,
  }
}

// A single handle leads to both ends, so it goes half the way and from there
// to where smooth points want it.
const placeSingle = (
  start: Point,
  handle: Point,
  end: Point,
  movedEnd: Point,
  isHeld: { start: boolean; end: boolean }
) => {
  const share =
    distance(start, handle) /
    (distance(start, handle) + distance(handle, end) || 1)
  const moved = {
    x: handle.x + movedEnd.x - end.x,
    y: handle.y + movedEnd.y - end.y,
  }
  const place = mix(handle, moved, share)
  const along = isHeld.start && directionOf(start, handle)
  const back = isHeld.end && directionOf(end, handle)
  const anchors = [
    ...(along ? [{ point: start, direction: along }] : []),
    ...(back ? [{ point: movedEnd, direction: back }] : []),
  ]
  const target = meet(place, anchors)
  const way = distance(place, target)
  // Between almost straight ends that is far away or beyond an end.
  const reach = Math.min(
    distance(start, end) * MAX_GIVE,
    distance(place, start) / 2,
    distance(place, movedEnd) / 2
  )
  return way <= reach
    ? placeHandle(target, anchors)
    : roundPoint(mix(place, target, reach / way))
}

const turnBehind = (to: Point, near: Point, behind: Point) => {
  const length = distance(to, behind)
  const direction = directionOf(near, to)
  if (!direction || length === 0) return behind
  return placeHandle(
    { x: to.x + direction.x * length, y: to.y + direction.y * length },
    [{ point: to, direction }]
  )
}

// Where the handles go so that the curve is stretched and not bent. It is
// stretched by itself along the direction in which it leaves the point that
// stays, and by itself across, as type designers draw longer strokes.
export const followMove = (
  points: Point[],
  { stays, handles, moves, isSmooth, isSmoothFar, behind }: FollowingCurve,
  by: Point
): PlacedHandle[] => {
  const start = points[stays]!
  const end = points[moves]!
  const places = handles.map((index) => points[index]!)
  const number = (placed: Point[]) =>
    placed.map(({ x, y }, order) => ({ index: handles[order]!, x, y }))
  const shifted = (point: Point) => ({ x: point.x + by.x, y: point.y + by.y })
  const along = [...places, end].reduce<Point | null>(
    (found, point) => found ?? directionOf(start, point),
    null
  )
  const before = subtract(end, start)
  const after = subtract(shifted(end), start)
  const size = Math.hypot(before.x, before.y)
  const hasBehind = isSmooth && behind !== undefined
  if (by.x === 0 && by.y === 0) {
    return number(places).concat(
      hasBehind ? [{ ...points[behind]!, index: behind }] : []
    )
  }
  if (!along || size === 0) return number(places.map(shifted))

  const isHeld = isSmooth && !hasBehind
  const finish = (placed: Point[]) => {
    if (!hasBehind) return number(placed)
    const turned = turnBehind(
      shifted(end),
      placed.at(-1)!,
      shifted(points[behind]!)
    )
    return [...number(placed), { index: behind, x: turned.x, y: turned.y }]
  }
  if (places.length === 1) {
    return finish([
      placeSingle(start, places[0]!, end, shifted(end), {
        start: isSmoothFar,
        end: isHeld,
      }),
    ])
  }

  const across = { x: -along.y, y: along.x }
  const weight = (SMALL_SHARE * size) ** 2
  const whole = Math.hypot(after.x, after.y) / size
  const stretchOf = (axis: Point) => {
    const from = dot(before, axis)
    return limit(
      (from * dot(after, axis) + weight * whole) / (from ** 2 + weight)
    )
  }
  const stretch = [stretchOf(along), stretchOf(across)] as const
  const place = (point: Point): Point => {
    const { x, y } = subtract(point, start)
    const a = (x * along.x + y * along.y) * stretch[0]
    const b = cross(along, { x, y }) * stretch[1]
    return {
      x: start.x + along.x * a + across.x * b,
      y: start.y + along.y * a + across.y * b,
    }
  }
  const reached = place(end)
  const rest = subtract(shifted(end), reached)
  const way = [start, ...places, end]
  const lengths = way
    .slice(1)
    .map((point, index) => distance(way[index]!, point))
  const total = lengths.reduce((sum, length) => sum + length, 0)
  let done = 0
  const placed = places.map((point, index) => {
    done += lengths[index]!
    const { x, y } = place(point)
    if (index === 0) {
      if (distance(point, start) === 0) return point
      // It stays in line with what lies behind its point.
      return placeHandle({ x, y }, [{ point: start, direction: along }])
    }
    if (isHeld && index === places.length - 1) return shifted(point)
    const share = done / total
    return {
      x: Math.round(x + rest.x * share),
      y: Math.round(y + rest.y * share),
    }
  })
  return finish(placed)
}
