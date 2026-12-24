import type { StrokeNode } from '@/domain'
import {
  cross,
  directionOf,
  distance,
  dot,
  mix,
  subtract,
  turnBetween,
  type Curve,
  type Point,
} from '@/lib/curves/bezier'
import { fitCubicToSpan, type SpanFit } from '@/lib/curves/fitSpan'
import { along } from '@/lib/strokes/sides'
import { smoothPoints, STEP } from '@/lib/writing/smooth'

// In degrees.
const CORNER = 45
const MAX_SPLITS = 5
const SPLITS = [0.3, 0.4, 0.5, 0.6, 0.7]
// Of its length.
const STRAIGHT_SLACK = 0.008
const MAX_FITTED = 36
const LEANS = [-12, -6, 6, 12]

interface Place extends Point {
  direction: Point
}

const findCorners = (points: Point[], reach: number): number[] => {
  const corners: number[] = []
  let best: { index: number; turn: number } | null = null
  // Smoothing pulls a corner in, so its tip is what lies farthest out.
  const findTip = (index: number) => {
    const middle = mix(points[index - reach]!, points[index + reach]!, 0.5)
    let tip = index
    const half = Math.floor(reach / 2)
    for (let at = index - half; at <= index + half; at += 1) {
      if (distance(points[at]!, middle) > distance(points[tip]!, middle)) {
        tip = at
      }
    }
    return tip
  }
  for (let index = reach; index < points.length - reach; index += 1) {
    const turn = turnBetween(
      directionOf(points[index - reach]!, points[index]!),
      directionOf(points[index]!, points[index + reach]!)
    )
    if (turn >= CORNER && turn > (best?.turn ?? 0)) {
      best = { index, turn }
    } else if (best && index - best.index >= reach) {
      corners.push(findTip(best.index))
      best = null
    }
  }
  return best ? [...corners, findTip(best.index)] : corners
}

const lean = ({ x, y }: Point, degrees: number): Point => {
  const angle = (degrees * Math.PI) / 180
  const [c, s] = [Math.cos(angle), Math.sin(angle)]
  return { x: x * c - y * s, y: x * s + y * c }
}

const toSpan = (places: Place[]): Curve[] =>
  places.slice(1).map((to, index) => {
    const from = places[index]!
    const third = distance(from, to) / 3
    return [
      from,
      along(from, from.direction, third),
      along(to, to.direction, -third),
      to,
    ]
  })

const isStraight = (places: Place[], allowed: number) => {
  const [from, to] = [places[0]!, places.at(-1)!]
  const chord = directionOf(from, to)
  if (!chord) return true
  const length = distance(from, to)
  const most = Math.max(allowed, length * STRAIGHT_SLACK)
  return places.every((place) => {
    const step = subtract(place, from)
    const ahead = dot(chord, step)
    return (
      Math.abs(cross(chord, step)) <= most &&
      ahead >= -allowed &&
      ahead <= length + allowed
    )
  })
}

// A hand sets off and stops less surely than it goes on in between, so other
// directions are tried at the two ends.
const fitPiece = (all: Place[], isStart: boolean, isEnd: boolean) => {
  const step = Math.ceil(all.length / MAX_FITTED)
  const places = all.filter(
    (_, index) => index % step === 0 || index === all.length - 1
  )
  let best: SpanFit | null = null
  const attempt = (first: number, last: number) => {
    const span = toSpan(
      places.map((place, index) => {
        const degrees =
          index === 0 ? first : index === places.length - 1 ? last : 0
        return degrees
          ? { ...place, direction: lean(place.direction, degrees) }
          : place
      })
    )
    const fit = fitCubicToSpan(span)
    if (!fit || (best && fit.error >= best.error)) return false
    best = fit
    return true
  }
  attempt(0, 0)
  let [first, last] = [0, 0]
  if (isStart) {
    for (const degrees of LEANS) if (attempt(degrees, last)) first = degrees
  }
  if (isEnd) {
    for (const degrees of LEANS) if (attempt(first, degrees)) last = degrees
  }
  return best as SpanFit | null
}

const fitPieces = (
  places: Place[],
  allowed: number,
  isStart = true,
  isEnd = true,
  splits = 0
): Curve[] => {
  const [from, to] = [places[0]!, places.at(-1)!]
  // A straight piece next to a curve would make a corner.
  if (places.length < 3 || (isStart && isEnd && isStraight(places, allowed))) {
    return [[from, to]]
  }
  const whole = fitPiece(places, isStart, isEnd)
  if (whole && (whole.error <= allowed || splits === MAX_SPLITS)) {
    return [whole.curve]
  }
  if (places.length < 7 || splits === MAX_SPLITS) {
    return whole ? [whole.curve] : [[from, to]]
  }
  const { at } = SPLITS.map((share) => {
    const index = Math.round((places.length - 1) * share)
    const halves = [
      fitPiece(places.slice(0, index + 1), false, false),
      fitPiece(places.slice(index), false, false),
    ]
    return {
      at: index,
      error: Math.max(...halves.map((half) => half?.error ?? Infinity)),
    }
  }).reduce((best, next) => (next.error < best.error ? next : best))
  return [
    ...fitPieces(places.slice(0, at + 1), allowed, isStart, false, splits + 1),
    ...fitPieces(places.slice(at), allowed, false, isEnd, splits + 1),
  ]
}

const toNode = ({ x, y }: Point, more: Omit<StrokeNode, 'x' | 'y'>) => ({
  ...more,
  x: Math.round(x) + 0,
  y: Math.round(y) + 0,
})

// The calm points are less shaky, for the directions only.
const fitSection = (points: Point[], calm: Point[], allowed: number) =>
  fitPieces(
    points.map((point, index) => ({
      ...point,
      direction: directionOf(
        calm[Math.max(0, index - 1)]!,
        calm[Math.min(calm.length - 1, index + 1)]!
      ) ?? { x: 1, y: 0 },
    })),
    allowed
  )

// A line with few points through many that are evenly apart. Shake is how far a
// hand strays from where it means to go.
export const fitLine = (points: Point[], shake: number): StrokeNode[] => {
  const steady = smoothPoints(points, shake / 3)
  const corners = findCorners(
    steady,
    Math.max(3, Math.round((shake * 4) / STEP))
  )
  const stops = [0, ...corners, points.length - 1]
  const line: StrokeNode[] = [toNode(points[0]!, { kind: 'oncurve' })]
  stops.slice(1).forEach((stop, index) => {
    const from = stops[index]!
    const section = points.slice(from, stop + 1)
    section[0] = index === 0 ? points[0]! : steady[from]!
    if (stop < points.length - 1) section[section.length - 1] = steady[stop]!
    const curves = fitSection(
      smoothPoints(section, shake),
      smoothPoints(section, shake * 3),
      shake
    )
    curves.forEach((curve, piece) => {
      line.push(
        ...curve
          .slice(1, -1)
          .map((handle) => toNode(handle, { kind: 'offcurve' })),
        toNode(curve.at(-1)!, {
          kind: 'oncurve',
          ...(piece < curves.length - 1 && { smooth: true }),
        })
      )
    })
  })
  return line
}
