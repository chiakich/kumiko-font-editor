import {
  cross,
  directionOf,
  distance,
  dot,
  endDirection,
  startDirection,
  subtract,
  type Curve,
  type Point,
} from '@/lib/curves/bezier'
import { findExtremes } from '@/lib/curves/addExtremes'
import {
  listCurves,
  moveHandle,
  nextKnot,
  type Contour,
  type Segment,
} from '@/lib/curves/contour'
import { fitCubicToSpan, fitQuadraticToSpan } from '@/lib/curves/fitSpan'

const SAME_PLACE = 0.5
// Two rounded points can be this far off the line that they were drawn on.
const ROUNDING = 0.75
const EXACT = 0.25
const MAX_MOVE = 1
// Small shapes show a smaller change.
const MAX_MOVE_SHARE = 0.02
const STRAIGHT = Math.cos((2.5 * Math.PI) / 180)
const NEARLY_STRAIGHT = Math.cos((8 * Math.PI) / 180)
const LEVEL = Math.sin((1.5 * Math.PI) / 180)

const distanceToLine = (point: Point, from: Point, to: Point) => {
  const length = distance(from, to)
  return length > 0
    ? Math.abs(cross(subtract(to, from), subtract(point, from))) / length
    : distance(point, from)
}

const isBetween = (point: Point, from: Point, to: Point, slack = 0) => {
  const span = subtract(to, from)
  const at = dot(subtract(point, from), span)
  const size = dot(span, span)
  const extra = slack * Math.sqrt(size)
  return at >= -extra && at <= size + extra
}

const isLevel = (from: Point, to: Point) => from.x === to.x || from.y === to.y

// The path goes on without a corner, but for what rounding may do.
const goesStraightOn = (before: Point, point: Point, after: Point) => {
  const into = directionOf(before, point)
  const out = directionOf(point, after)
  if (!into || !out) return false
  const turn = dot(into, out)
  if (turn >= STRAIGHT) return true
  const shorter = Math.min(distance(before, point), distance(point, after))
  return (
    turn >= NEARLY_STRAIGHT && Math.abs(cross(into, out)) * shorter <= ROUNDING
  )
}

interface Shape extends Contour {
  // The curves that a segment stands for, so small moves do not add up.
  origins: Curve[][]
}

const previousIndex = ({ path, knots }: Shape, index: number) =>
  index > 0 ? index - 1 : path.closed ? knots.length - 1 : null

const deviatesLess = (shape: Shape, index: number, limit: number) => {
  const start = shape.knots[index]!
  const end = nextKnot(shape, index)
  return (
    distance(start, end) > SAME_PLACE &&
    shape.segments[index]!.handles.every(
      (handle) =>
        distanceToLine(handle, start, end) <= limit &&
        isBetween(handle, start, end, SAME_PLACE)
    )
  )
}

// A line between two curves must not leave a corner where there was none.
const keepsFlow = (shape: Shape, index: number) => {
  const { handles } = shape.segments[index]!
  const start = shape.knots[index]!
  const end = nextKnot(shape, index)
  const before = previousIndex(shape, index)
  const after = shape.segments[(index + 1) % shape.knots.length]
  const from =
    before === null
      ? null
      : (shape.segments[before]!.handles.at(-1) ?? shape.knots[before]!)
  const to = after
    ? (after.handles[0] ?? nextKnot(shape, (index + 1) % shape.knots.length))
    : null
  return (
    (!from ||
      !goesStraightOn(from, start, handles[0]!) ||
      goesStraightOn(from, start, end)) &&
    (!to ||
      !goesStraightOn(handles.at(-1)!, end, to) ||
      goesStraightOn(start, end, to))
  )
}

const straighten = (shapes: Shape[]) => {
  shapes[0]!.segments.forEach(({ kind }, index) => {
    if (
      (kind === 'cubic' || kind === 'quadratic') &&
      shapes.every(
        (shape) =>
          deviatesLess(shape, index, ROUNDING) && keepsFlow(shape, index)
      )
    ) {
      for (const shape of shapes) {
        shape.segments[index] = { kind: 'line', handles: [], isChanged: true }
        shape.origins[index] = [[shape.knots[index]!, nextKnot(shape, index)]]
      }
    }
  })
}

const isRemovable = (shapes: Shape[], index: number) =>
  // A file may refer to a point by its name.
  shapes.every(({ knots }) => !knots[index]!.name) &&
  index > 0 &&
  (shapes[0]!.path.closed || index < shapes[0]!.knots.length - 1)

const hasSpareKnot = ({ path, knots, segments }: Shape) => {
  const isPolygon = segments.every(({ kind }) => kind === 'line')
  return knots.length > (path.closed && isPolygon ? 3 : 2)
}

const isNothing = (shape: Shape, index: number) => {
  const start = shape.knots[index]!
  return [...shape.segments[index]!.handles, nextKnot(shape, index)].every(
    (point) => distance(start, point) <= SAME_PLACE
  )
}

const removeDoubles = (shapes: Shape[]) => {
  const [first] = shapes
  let index = 0
  while (index < first!.segments.length) {
    const next = (index + 1) % first!.knots.length
    const spare = [next, index].find((knot) => isRemovable(shapes, knot))
    if (
      spare === undefined ||
      !hasSpareKnot(first!) ||
      !shapes.every((shape) => isNothing(shape, index))
    ) {
      index += 1
      continue
    }
    for (const shape of shapes) {
      shape.knots.splice(spare, 1)
      shape.segments.splice(index, 1)
      shape.origins.splice(index, 1)
      // The point that stays may have been reached by another kind of segment.
      const before = (index || shape.segments.length) - 1
      const segment = shape.segments[before]
      if (segment) shape.segments[before] = { ...segment, isChanged: true }
    }
  }
}

const isOnLine = (shape: Shape, index: number) => {
  const before = shape.knots[index - 1]!
  const knot = shape.knots[index]!
  const after = nextKnot(shape, index)
  const passed = [...shape.origins[index - 1]!, ...shape.origins[index]!].flat()
  return (
    goesStraightOn(before, knot, after) &&
    (isLevel(before, after) ||
      !(isLevel(before, knot) || isLevel(knot, after))) &&
    passed.every(
      (point) =>
        distanceToLine(point, before, after) <= ROUNDING &&
        isBetween(point, before, after)
    )
  )
}

const mergeCurves = (shape: Shape, index: number): Point[] | null => {
  const knot = shape.knots[index]!
  const before = shape.segments[index - 1]!
  const after = shape.segments[index]!
  const isCubic = before.kind === 'cubic'
  if (!isCubic && before.handles.length + after.handles.length > 2) return null
  const into = before.handles.at(-1)!
  const out = after.handles[0]!
  const level = directionOf(into, out)
  if (
    !level ||
    Math.min(Math.abs(level.x), Math.abs(level.y)) < LEVEL ||
    !goesStraightOn(into, knot, out)
  ) {
    return null
  }
  // Where a straight part runs into a curve, the point between has a purpose.
  if (
    deviatesLess(shape, index - 1, EXACT) !== deviatesLess(shape, index, EXACT)
  ) {
    return null
  }
  const start = shape.knots[index - 1]!
  const end = nextKnot(shape, index)
  const turnOf = (curve: Curve) => {
    const from = startDirection(curve)
    const to = endDirection(curve)
    const turn = from && to ? cross(to, from) : 0
    return Math.abs(turn) < 0.02 ? 0 : Math.sign(turn)
  }
  const turns = [
    turnOf([start, ...before.handles, knot]),
    turnOf([knot, ...after.handles, end]),
  ]
  if (turns[0]! * turns[1]! < 0) return null
  const span = [...shape.origins[index - 1]!, ...shape.origins[index]!]
  const fit = isCubic ? fitCubicToSpan(span) : fitQuadraticToSpan(span)
  const limit = Math.min(MAX_MOVE, distance(start, end) * MAX_MOVE_SHARE)
  if (!fit || fit.error > limit || findExtremes(fit.curve).length > 0) {
    return null
  }
  return fit.curve.slice(1, -1)
}

const joinSegments = (shape: Shape, index: number, segment: Segment) => {
  shape.knots.splice(index, 1)
  shape.segments.splice(index - 1, 2, segment)
  shape.origins.splice(index - 1, 2, [
    ...shape.origins[index - 1]!,
    ...shape.origins[index]!,
  ])
}

const removeSpareKnots = (shapes: Shape[], isLines: boolean) => {
  const [first] = shapes
  let index = 1
  while (index < first!.segments.length) {
    const before = first!.segments[index - 1]!.kind
    const { kind } = first!.segments[index]!
    if (
      before !== kind ||
      kind === 'other' ||
      (kind === 'line') !== isLines ||
      !isRemovable(shapes, index) ||
      !hasSpareKnot(first!)
    ) {
      index += 1
      continue
    }
    if (kind === 'line') {
      if (shapes.every((shape) => isOnLine(shape, index))) {
        for (const shape of shapes) {
          joinSegments(shape, index, { kind, handles: [], isChanged: true })
        }
      } else {
        index += 1
      }
      continue
    }
    const merged: Point[][] = []
    for (const shape of shapes) {
      const handles = mergeCurves(shape, index)
      if (!handles) break
      merged.push(handles)
    }
    if (merged.length < shapes.length) {
      index += 1
      continue
    }
    shapes.forEach((shape, master) => {
      const handles = merged[master]!
      const originals = [
        shape.segments[index - 1]!.handles[0],
        shape.segments[index]!.handles.at(-1),
      ]
      joinSegments(shape, index, {
        kind,
        handles: handles.map((handle, at) => moveHandle(originals[at], handle)),
        isChanged: true,
      })
    })
  }
}

const markSmooth = (shape: Shape) => {
  let count = 0
  shape.knots.forEach((knot, index) => {
    const after = shape.segments[index]
    const before =
      shape.segments[index - 1] ??
      (shape.path.closed ? shape.segments.at(-1) : undefined)
    if (!before || !after || knot.smooth) return
    if (before.kind === 'line' && after.kind === 'line') return
    const from =
      before.handles.at(-1) ?? shape.knots[(index || shape.knots.length) - 1]!
    const to = after.handles[0] ?? nextKnot(shape, index)
    if (goesStraightOn(from, knot, to)) {
      shape.knots[index] = { ...knot, smooth: true }
      count += 1
    }
  })
  return count
}

export interface CleanResult {
  contours: Contour[]
  // In the first contour.
  smoothed: number
}

// Takes the same contour of every master and removes what all can do without.
export const cleanContours = (contours: Contour[]): CleanResult => {
  const shapes = contours.map(
    (contour): Shape => ({
      path: contour.path,
      knots: [...contour.knots],
      segments: [...contour.segments],
      origins: contour.segments.map((_, index) => listCurves(contour, index)),
    })
  )
  removeDoubles(shapes)
  removeSpareKnots(shapes, false)
  straighten(shapes)
  removeSpareKnots(shapes, true)
  const [smoothed] = shapes.map(markSmooth)
  return { contours: shapes, smoothed: smoothed! }
}
