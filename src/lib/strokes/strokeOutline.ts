import type { PathNode, PathSegmentType } from '@/domain'
import { createOffCurveNode, createOnCurveNode, generateId } from '@/domain'
import {
  cross,
  directionOf,
  distance,
  dot,
  endDirection,
  findTurns,
  pointAt,
  roundPoint,
  startDirection,
  subtract,
  turnBetween,
  type Curve,
  type Point,
} from '@/lib/curves/bezier'
import { fitCubicToSpan } from '@/lib/curves/fitSpan'
import { searchSpan } from '@/lib/curves/searchSpan'
import {
  getQuadraticControls,
  type Cubic,
} from '@/lib/fontFormats/cubicToQuadratic'
import type { Stroke } from '@/lib/strokes/stroke'
import { directionAt } from '@/lib/strokes/strokeLine'
import {
  along,
  leftOf,
  markExtremes,
  reverse,
  snapToAxis,
  traceSections,
  type Section,
  type Side,
  type SidePoint,
} from '@/lib/strokes/strokeSides'

const TOLERANCE = 1
const MAX_SPLITS = 3
const MIN_KNOT_LENGTH = 8
const SMOOTH_TURN = 6
const STRAIGHT_TURN = 0.75
const KAPPA = 0.5522847498307936

const isStraight = (points: SidePoint[]) => {
  const start = points[0]!
  const chord = directionOf(start, points.at(-1)!)
  return (
    !chord ||
    points.every(
      (point) =>
        turnBetween(chord, point.direction) < STRAIGHT_TURN &&
        Math.abs(cross(chord, subtract(point, start))) < 0.5
    )
  )
}

// Exact enough between points this close.
const traceSpan = (points: SidePoint[]): Curve[] =>
  points.slice(1).flatMap((to, index) => {
    const from = points[index]!
    const third = distance(from, to) / 3
    return third > 1e-3
      ? [
          [
            from,
            along(from, from.direction, third),
            along(to, to.direction, -third),
            to,
          ],
        ]
      : []
  })

const roundEnds = (points: SidePoint[]) =>
  points.map((point, index) =>
    index === 0 || index === points.length - 1
      ? { ...point, ...roundPoint(point) }
      : point
  )

const fitSpan = (trace: SidePoint[], splits = 0): Curve[] => {
  const points = roundEnds(trace)
  const start = points[0]!
  const end = points.at(-1)!
  if (points.length < 3 || isStraight(points)) {
    return [[start, end]]
  }
  const span = traceSpan(points)
  const fit = fitCubicToSpan(span)
  if (fit && fit.error <= TOLERANCE) {
    return [fit.curve]
  }
  if (splits < MAX_SPLITS && points.length > 5) {
    const middle = Math.floor(points.length / 2)
    return [
      ...fitSpan(points.slice(0, middle + 1), splits + 1),
      ...fitSpan(points.slice(middle), splits + 1),
    ]
  }
  if (fit) return [fit.curve]
  const handles = searchSpan(span, {
    kind: 'cubic',
    count: 2,
    turnOf: () => 0,
  })
  return [[start, ...(handles ?? []), end]]
}

const fitSide = (side: Side): Curve[] => {
  const { points } = side
  if (side.isStraight) {
    return [[roundPoint(points[0]!), roundPoint(points.at(-1)!)]]
  }
  const curves: Curve[] = []
  let from = 0
  for (let index = 1; index < points.length; index += 1) {
    const isEnd = index === points.length - 1
    const isApart =
      distance(points[from]!, points[index]!) >= MIN_KNOT_LENGTH &&
      distance(points[index]!, points.at(-1)!) >= MIN_KNOT_LENGTH
    if (isEnd || (points[index]!.isKnot && isApart)) {
      curves.push(...fitSpan(points.slice(from, index + 1)))
      from = index
    }
  }
  return curves
}

const reverseCurves = (curves: Curve[]) =>
  curves.map((curve) => curve.toReversed()).toReversed()

const CAP_STEPS = 10

const traceCurve = (curve: Curve): SidePoint[] => {
  const places = Array.from(
    { length: CAP_STEPS + 1 },
    (_, step) => step / CAP_STEPS
  )
  return [...places, ...findTurns(curve, 'x'), ...findTurns(curve, 'y')]
    .sort((left, right) => left - right)
    .map((t) => {
      const direction = snapToAxis(directionAt(curve, t))
      return { ...pointAt(curve, t), direction, heading: direction }
    })
}

// From one side around the end of the line to the other.
const makeRoundEnd = (
  into: Curve,
  out: Curve,
  end: SidePoint,
  isStart: boolean
): Curve[] => {
  const forward = isStart ? reverse(end.direction) : end.direction
  const across = leftOf(forward)
  const from = into.at(-1)!
  const to = out[0]!
  const reachOf = (side: Point) =>
    KAPPA * Math.max(0, dot(subtract(end, side), forward))
  const halfOf = (side: Point) =>
    KAPPA * Math.abs(dot(subtract(end, side), across))
  const points = [
    ...traceCurve([
      from,
      along(
        from,
        reverse(endDirection(into) ?? reverse(forward)),
        reachOf(from)
      ),
      along(end, across, -halfOf(from)),
      end,
    ]),
    ...traceCurve([
      end,
      along(end, across, halfOf(to)),
      along(to, reverse(startDirection(out) ?? reverse(forward)), reachOf(to)),
      to,
    ]).slice(1),
  ]
  return fitSide({ points: markExtremes(points), isStraight: false })
}

const makeOutline = (sections: Section[], isRound: boolean): Curve[] => {
  const right = sections.flatMap((section) => section.right.flatMap(fitSide))
  const left = reverseCurves(
    sections.flatMap((section) => section.left.flatMap(fitSide))
  )
  const isWide = (half: number) => isRound && half >= 1
  const endOf = (
    into: Curve,
    out: Curve,
    section: Section,
    isStart: boolean
  ) =>
    isWide(isStart ? section.startHalf : section.endHalf)
      ? makeRoundEnd(into, out, isStart ? section.start : section.end, isStart)
      : [[into.at(-1)!, out[0]!]]
  const curves = [
    ...right,
    ...endOf(right.at(-1)!, left[0]!, sections.at(-1)!, false),
    ...left,
    ...endOf(left.at(-1)!, right[0]!, sections[0]!, true),
  ]
  return joinCurves(curves)
}

const isLine = (curve: Curve) => curve.length === 2

const isOnLine = (from: Point, point: Point, to: Point) => {
  const chord = directionOf(from, to)
  const into = directionOf(from, point)
  const out = directionOf(point, to)
  return (
    Boolean(chord && into && out) &&
    turnBetween(into, out) < 90 &&
    Math.abs(cross(chord!, { x: point.x - from.x, y: point.y - from.y })) < 0.6
  )
}

// Closes the gaps between the pieces and leaves out points that say nothing.
const joinCurves = (pieces: Curve[]): Curve[] => {
  const curves: Curve[] = []
  const add = (curve: Curve) => {
    if (distance(curve[0]!, curve.at(-1)!) < 0.5) return
    const before = curves.at(-1)
    if (
      before &&
      isLine(before) &&
      isLine(curve) &&
      isOnLine(before[0]!, curve[0]!, curve[1]!)
    ) {
      curves[curves.length - 1] = [before[0]!, curve[1]!]
      return
    }
    curves.push(curve)
  }
  for (const piece of pieces) {
    const before = curves.at(-1)?.at(-1)
    if (before && distance(before, piece[0]!) >= 0.5) {
      add([before, piece[0]!])
    }
    add(piece)
  }
  const first = curves[0]
  const last = curves.at(-1)
  if (
    curves.length > 3 &&
    isLine(first!) &&
    isLine(last!) &&
    isOnLine(last![0]!, first![0]!, first![1]!)
  ) {
    curves[0] = [last![0]!, first![1]!]
    curves.pop()
  }
  return curves
}

const isSmoothAt = (into: Curve, out: Curve) => {
  if (isLine(into) && isLine(out)) return false
  const back = endDirection(into)
  return (
    turnBetween(back && { x: -back.x, y: -back.y }, startDirection(out)) <
    SMOOTH_TURN
  )
}

const makeNodes = (curves: Curve[], kind: 'cubic' | 'quadratic'): PathNode[] =>
  curves.flatMap((curve, index) => {
    const into = curves.at(index - 1)!
    const { x, y } = curve[0]!
    const segmentType: PathSegmentType = isLine(into) ? 'line' : kind
    const handles =
      kind === 'quadratic' && !isLine(curve)
        ? getQuadraticControls(curve as Cubic, TOLERANCE).map(roundPoint)
        : curve.slice(1, -1)
    return [
      createOnCurveNode(
        generateId('node'),
        x,
        y,
        segmentType,
        isSmoothAt(into, curve)
      ),
      ...handles.map((handle) =>
        createOffCurveNode(generateId('node'), handle.x, handle.y)
      ),
    ]
  })

export interface OutlineOptions {
  kind: 'cubic' | 'quadratic'
}

// Null when there is no line to speak of.
export const outlineStroke = (
  stroke: Stroke,
  { kind }: OutlineOptions
): PathNode[] | null => {
  const sections = traceSections(stroke)
  if (sections.length === 0) return null
  const outline = makeOutline(sections, stroke.cut === 'round')
  if (outline.length < 3) return null
  return makeNodes(stroke.isClockwise ? reverseCurves(outline) : outline, kind)
}
