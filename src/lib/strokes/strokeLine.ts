import type { StrokeNode } from '@/domain'
import {
  directionOf,
  distance,
  endDirection,
  mix,
  pointAt,
  splitAt,
  startDirection,
  subtract,
  turnBetween,
  type Curve,
  type Point,
} from '@/lib/curves/bezier'
import type { Stroke } from '@/lib/strokes/stroke'

const STEPS = 24

const roundNode = <T extends Point>(node: T): T => ({
  ...node,
  // Adding zero turns -0 into 0.
  x: Math.round(node.x) + 0,
  y: Math.round(node.y) + 0,
})

// Whole units would turn a short handle by some degrees, which makes a corner.
const roundFinely = <T extends Point>(node: T): T => ({
  ...node,
  x: Math.round(node.x * 100) / 100 + 0,
  y: Math.round(node.y * 100) / 100 + 0,
})

export const isLineValid = (line: StrokeNode[]) => {
  let handles = 0
  for (const [index, { kind, x, y }] of line.entries()) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false
    if (kind === 'offcurve') {
      handles += 1
      if (index === 0) return false
    } else {
      if (handles !== 0 && handles !== 2) return false
      handles = 0
    }
  }
  return handles === 0 && line.length > 1
}

export const listPointIndices = (line: StrokeNode[]) =>
  line.flatMap(({ kind }, index) => (kind === 'oncurve' ? [index] : []))

export interface LineSegment {
  // Where its first and last point are in the line.
  from: number
  to: number
  curve: Curve
}

export const listSegments = (line: StrokeNode[]): LineSegment[] => {
  const points = listPointIndices(line)
  return points.slice(1).map((to, index) => ({
    from: points[index]!,
    to,
    curve: line.slice(points[index]!, to + 1).map(({ x, y }) => ({ x, y })),
  }))
}

export const directionAt = (curve: Curve, t: number): Point => {
  const chord = directionOf(curve[0]!, curve.at(-1)!) ?? { x: 1, y: 0 }
  if (curve.length === 2) return chord
  if (t <= 0) return startDirection(curve) ?? chord
  if (t >= 1) {
    const back = endDirection(curve)
    return back ? { x: -back.x, y: -back.y } : chord
  }
  const [before] = splitAt(curve, t)
  const back = directionOf(before.at(-2)!, before.at(-1)!)
  return back ?? chord
}

// Vertical parts have one weight, horizontal ones another, slanted ones a bit
// of both.
export const weightAlong = (
  weight: Stroke['weight'],
  { x, y }: Point
): number => y * y * weight.x + x * x * weight.y

export interface LinePlace extends Point {
  segment: number
  t: number
  direction: Point
}

const placeAt = (
  { curve }: LineSegment,
  segment: number,
  t: number
): LinePlace => ({
  ...pointAt(curve, t),
  segment,
  t,
  direction: directionAt(curve, t),
})

const listPlaces = (line: StrokeNode[]) =>
  listSegments(line).flatMap((segment, index) =>
    Array.from({ length: STEPS + 1 }, (_, step) =>
      placeAt(segment, index, step / STEPS)
    )
  )

export const measureLine = (line: StrokeNode[]) =>
  listPlaces(line).reduce(
    ({ length, last }, place) => ({
      length: length + (last ? distance(last, place) : 0),
      last: place as Point | null,
    }),
    { length: 0, last: null as Point | null }
  ).length

// Evenly spread from one end to the other.
export const listLinePoints = (line: StrokeNode[], count: number) => {
  const places = listPlaces(line)
  const at = [0]
  for (const [index, place] of places.slice(1).entries()) {
    at.push(at[index]! + distance(places[index]!, place))
  }
  const length = at.at(-1)!
  let next = 1
  const points = Array.from({ length: count + 1 }, (_, step): Point => {
    const goal = (length * step) / count
    while (next < places.length - 1 && at[next]! < goal) next += 1
    const size = at[next]! - at[next - 1]!
    const share = size > 0 ? Math.min(1, (goal - at[next - 1]!) / size) : 0
    return mix(places[next - 1]!, places[next]!, share)
  })
  return { points, length }
}

export const measureLineBox = (line: StrokeNode[]) => {
  const places = listPlaces(line)
  const xs = places.map(({ x }) => x)
  const ys = places.map(({ y }) => y)
  return {
    x: [Math.min(...xs), Math.max(...xs)] as const,
    y: [Math.min(...ys), Math.max(...ys)] as const,
  }
}

export const findMiddle = (line: StrokeNode[]): LinePlace => {
  const places = listPlaces(line)
  let left = measureLine(line) / 2
  for (let index = 1; index < places.length; index += 1) {
    const from = places[index - 1]!
    const to = places[index]!
    const step = distance(from, to)
    if (step > 0 && step >= left) {
      const t = from.t + ((to.t - from.t) * left) / step
      return placeAt(listSegments(line)[to.segment]!, to.segment, t)
    }
    left -= step
  }
  return places[0]!
}

export const findNearestPlace = (
  line: StrokeNode[],
  point: Point
): LinePlace => {
  const segments = listSegments(line)
  const nearest = listPlaces(line).reduce((best, place) =>
    distance(place, point) < distance(best, point) ? place : best
  )
  let best = nearest
  let step = 1 / STEPS
  for (let round = 0; round < 12; round += 1) {
    step /= 2
    for (const t of [best.t - step, best.t + step]) {
      if (t < 0 || t > 1) continue
      const place = placeAt(segments[best.segment]!, best.segment, t)
      if (distance(place, point) < distance(best, point)) best = place
    }
  }
  return best
}

// How much of the line runs one way and how much the other, both 0 to 1.
export const measureDirections = (line: StrokeNode[]) => {
  let level = 0
  let upright = 0
  const places = listPlaces(line)
  for (let index = 1; index < places.length; index += 1) {
    const from = places[index - 1]!
    const to = places[index]!
    const direction = directionOf(from, to)
    if (!direction || from.segment !== to.segment) continue
    const length = distance(from, to)
    level += length * direction.x ** 2
    upright += length * direction.y ** 2
  }
  const total = level + upright || 1
  return { level: level / total, upright: upright / total }
}

const handlesBeside = (line: StrokeNode[], index: number) =>
  [index - 1, index + 1].filter((at) => line[at]?.kind === 'offcurve')

export const moveLinePoint = (
  line: StrokeNode[],
  index: number,
  to: Point
): StrokeNode[] => {
  const node = line[index]!
  const { x, y } = subtract(roundNode(to), node)
  const beside = handlesBeside(line, index)
  if (node.kind === 'oncurve') {
    const moving = new Set([index, ...beside])
    return line.map((item, at) =>
      moving.has(at)
        ? roundFinely({ ...item, x: item.x + x, y: item.y + y })
        : item
    )
  }
  const next = line.map((item, at) =>
    at === index ? roundNode({ ...item, x: to.x, y: to.y }) : item
  )
  // The handle on the other side of a smooth point turns with it.
  const anchorIndex =
    line[index - 1]?.kind === 'oncurve' ? index - 1 : index + 1
  const oppositeIndex = 2 * anchorIndex - index
  const anchor = line[anchorIndex]!
  const opposite = line[oppositeIndex]
  const direction = directionOf(to, anchor)
  if (anchor.smooth && opposite?.kind === 'offcurve' && direction) {
    const length = distance(anchor, opposite)
    next[oppositeIndex] = roundFinely({
      ...opposite,
      x: anchor.x + direction.x * length,
      y: anchor.y + direction.y * length,
    })
  }
  return next
}

// Moves the middle of a segment, which makes a straight one a curve.
export const bendSegment = (
  line: StrokeNode[],
  segment: number,
  by: Point
): StrokeNode[] => {
  const { from, to, curve } = listSegments(line)[segment]!
  const [first, second] =
    curve.length === 4
      ? [curve[1]!, curve[2]!]
      : [mix(curve[0]!, curve[1]!, 1 / 3), mix(curve[0]!, curve[1]!, 2 / 3)]
  const bend = (point: Point): StrokeNode =>
    roundNode({
      kind: 'offcurve',
      x: point.x + (by.x * 4) / 3,
      y: point.y + (by.y * 4) / 3,
    })
  const before = line.slice(0, from + 1)
  const after = line.slice(to)
  // A corner can turn on its own, a smooth point would have to follow.
  const free = (node: StrokeNode, hasOtherHandle: boolean): StrokeNode =>
    node.smooth && hasOtherHandle ? { ...node, smooth: false } : node
  before[from] = free(before[from]!, line[from - 1]?.kind === 'offcurve')
  after[0] = free(after[0]!, line[to + 1]?.kind === 'offcurve')
  return [...before, bend(first!), bend(second!), ...after]
}

// Closer to each other, points are hard to tell apart and of no use.
const MIN_GAP = 10

// Leaves the line where it is. Null when there is no room for a point.
export const addLinePoint = (
  line: StrokeNode[],
  { segment, t }: Pick<LinePlace, 'segment' | 't'>
): { line: StrokeNode[]; index: number } | null => {
  const { from, to, curve } = listSegments(line)[segment]!
  const [before, after] = splitAt(curve, t)
  const place = after[0]!
  if (
    distance(curve[0]!, place) < MIN_GAP ||
    distance(place, curve.at(-1)!) < MIN_GAP
  ) {
    return null
  }
  const isCurve = curve.length === 4
  const handle = ({ x, y }: Point): StrokeNode =>
    roundFinely({ kind: 'offcurve', x, y })
  const middle = [
    ...before.slice(1, -1).map(handle),
    roundFinely<StrokeNode>({
      kind: 'oncurve',
      ...place,
      ...(isCurve ? { smooth: true } : {}),
    }),
    ...after.slice(1, -1).map(handle),
  ]
  return {
    line: [...line.slice(0, from + 1), ...middle, ...line.slice(to)],
    index: from + (isCurve ? 3 : 1),
  }
}

// Null when what is left is no line any more.
export const removeLinePoint = (
  line: StrokeNode[],
  index: number
): StrokeNode[] | null => {
  const points = listPointIndices(line)
  const at = points.indexOf(index)
  if (points.length < 3 || at < 0) return null
  if (at === 0) return line.slice(points[1])
  if (at === points.length - 1) return line.slice(0, points.at(-2)! + 1)
  const from = points[at - 1]!
  const to = points[at + 1]!
  const [into, out] = [line.slice(from, index + 1), line.slice(index, to + 1)]
  if (into.length === 2 && out.length === 2) {
    return [...line.slice(0, from + 1), ...line.slice(to)]
  }
  // Longer handles take the curve about as far as the two did.
  const lengthen = (anchor: Point, handle: Point, share: number) => ({
    kind: 'offcurve' as const,
    ...mix(anchor, handle, 1 / Math.max(0.2, share)),
  })
  const first = into.length === 4 ? into[1]! : mix(into[0]!, into[1]!, 1 / 3)
  const last = out.length === 4 ? out[2]! : mix(out[1]!, out[0]!, 1 / 3)
  const share =
    distance(into[0]!, into.at(-1)!) /
    (distance(into[0]!, into.at(-1)!) + distance(out[0]!, out.at(-1)!) || 1)
  return [
    ...line.slice(0, from + 1),
    roundFinely(lengthen(line[from]!, first, share)),
    roundFinely(lengthen(line[to]!, last, 1 - share)),
    ...line.slice(to),
  ]
}

const SMOOTH_TURN = 1

export const isCornerAt = (line: StrokeNode[], index: number) => {
  const segments = listSegments(line)
  const next = segments.findIndex(({ from }) => from === index)
  return (
    next > 0 &&
    turnBetween(
      directionAt(segments[next - 1]!.curve, 1),
      directionAt(segments[next]!.curve, 0)
    ) > SMOOTH_TURN
  )
}

// Rounds a corner off, or lets a smooth point have one.
export const toggleLineCorner = (
  line: StrokeNode[],
  index: number
): StrokeNode[] => {
  const points = listPointIndices(line)
  const at = points.indexOf(index)
  if (at <= 0 || at === points.length - 1) return line
  const node = line[index]!
  if (node.smooth) {
    return line.map((item, place) =>
      place === index ? { ...item, smooth: false } : item
    )
  }
  const from = points[at - 1]!
  const to = points[at + 1]!
  const direction = directionOf(line[from]!, line[to]!)
  if (!direction) return line
  const handleAt = (side: -1 | 1, neighbour: Point): StrokeNode => {
    const length = (distance(node, neighbour) / 3) * side
    return roundFinely({
      kind: 'offcurve',
      x: node.x + direction.x * length,
      y: node.y + direction.y * length,
    })
  }
  const far = (own: number, neighbour: number, handle: number): StrokeNode =>
    Math.abs(own - neighbour) > 1
      ? line[handle]!
      : roundFinely({
          kind: 'offcurve',
          ...mix(line[neighbour]!, node, 1 / 3),
        })
  return [
    ...line.slice(0, from + 1),
    far(index, from, from + 1),
    handleAt(-1, line[from]!),
    { ...node, smooth: true },
    handleAt(1, line[to]!),
    far(index, to, to - 1),
    ...line.slice(to),
  ]
}

export const mapLine = (
  line: StrokeNode[],
  move: (point: Point) => Point
): StrokeNode[] => line.map((node) => roundFinely({ ...node, ...move(node) }))
