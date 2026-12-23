import type { PathData } from '@/domain'
import { directionOf, tracePoints, type Point } from '@/lib/curves/bezier'
import { listCurves, readContour } from '@/lib/curves/contour'
import { move, normalOf, rotate, signedTurn } from '@/lib/corners/outline'

// 'joint' is where strokes that are contours of their own overlap or touch, so
// that the corner does not show. 'bend' is the inner corner of a stroke that turns.
export type CornerKind = 'outer' | 'inner' | 'bend' | 'joint'

export type HasInk = (point: Point) => boolean

const CURVE_STEPS = 6
const PROBE = 3
const STRIDE = 6
const MOST_STRIDES = 60
const LONGEST_BEND = 1.6
// Still inside the ink where the outside of the bend is round.
const WITHIN = 0.4
const AROUND = [0.15, 0.32, 0.5, 0.68, 0.85]

export const makeInkTest = (paths: PathData[]): HasInk => {
  const shapes = paths.flatMap((path) => {
    const contour = path.closed ? readContour(path) : null
    if (!contour?.segments.length) return []
    const points = contour.segments.flatMap((_, index) =>
      listCurves(contour, index).flatMap((curve) =>
        tracePoints(curve, CURVE_STEPS).slice(1)
      )
    )
    const xs = points.map(({ x }) => x)
    const ys = points.map(({ y }) => y)
    return {
      points,
      xMin: Math.min(...xs),
      xMax: Math.max(...xs),
      yMin: Math.min(...ys),
      yMax: Math.max(...ys),
    }
  })
  return ({ x, y }) => {
    let winding = 0
    for (const { points, xMin, xMax, yMin, yMax } of shapes) {
      if (x < xMin || x > xMax || y < yMin || y > yMax) continue
      let from = points.at(-1)!
      for (const to of points) {
        if (from.y > y !== to.y > y) {
          const at = from.x + ((y - from.y) / (to.y - from.y)) * (to.x - from.x)
          if (at > x) winding += to.y > from.y ? 1 : -1
        }
        from = to
      }
    }
    return winding !== 0
  }
}

export const readCornerKind = (
  hasInk: HasInk,
  corner: Point,
  into: Point,
  out: Point,
  room: number
): CornerKind => {
  const reach = Math.min(PROBE, room * 0.4)
  const back = { x: -into.x, y: -into.y }
  // The narrow side lies between the two edges, the wide side around them.
  const narrow = signedTurn(out, back)
  const wide = narrow - Math.sign(narrow || 1) * 2 * Math.PI
  const probe = (angle: number) =>
    hasInk(move(corner, rotate(out, angle), reach))
  const around = AROUND.filter((share) => probe(wide * share)).length
  if (probe(narrow / 2)) return around === 0 ? 'outer' : 'joint'
  return around === AROUND.length ? 'inner' : 'joint'
}

export const readArcKind = (
  hasInk: HasInk,
  middle: Point,
  direction: Point,
  turn: number
): CornerKind => {
  const inside = normalOf(direction, Math.sign(turn))
  const isInside = hasInk(move(middle, inside, PROBE / 2))
  const isOutside = hasInk(move(middle, inside, -PROBE / 2))
  if (isInside === isOutside) return 'joint'
  return isInside ? 'outer' : 'inner'
}

// Beyond the bend of a stroke the ink ends soon both ways, beyond a crossing it
// goes on along one of the strokes.
export const isBend = (
  hasInk: HasInk,
  corner: Point,
  into: Point,
  out: Point
) => {
  const ahead = directionOf(out, into)
  if (!ahead) return false
  const start = move(corner, ahead, PROBE)
  const back = { x: -out.x, y: -out.y }
  const hasInkAt = (direction: Point, step: number) =>
    hasInk(move(start, direction, step * STRIDE))
  let width = 1
  while (hasInkAt(into, width) && hasInkAt(back, width)) {
    width += 1
    if (width > MOST_STRIDES) return false
  }
  const far = hasInkAt(into, width) ? into : back
  const limit = Math.ceil(width * LONGEST_BEND)
  for (let step = width; step <= limit; step += 1) {
    if (hasInkAt(far, step)) continue
    // Between the short arms of a small crossing it is white.
    const near = far === into ? back : into
    const across = move(start, near, width * STRIDE * WITHIN)
    return hasInk(move(across, far, step * STRIDE * WITHIN))
  }
  return false
}
