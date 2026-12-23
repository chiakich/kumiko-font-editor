import type { PathData } from '@/domain'
import { turnAt, type Curve } from '@/lib/curves/bezier'
import {
  listCurves,
  moveHandle,
  writeContour,
  type Contour,
  type Segment,
} from '@/lib/curves/contour'
import { searchSpan } from '@/lib/curves/searchSpan'

const LINE: Segment = { kind: 'line', handles: [], isChanged: true }
const CORNER = 20
const SMOOTH = 5

// The segment that takes the place of a run of segments. How many handles it has
// goes by the kinds and never by the shape, so that the same deletion in every
// master gives outlines that still fit each other.
const joinSpan = (
  contour: Contour,
  indices: number[],
  turnOf: (curves: Curve[]) => number
): Segment => {
  const old = indices.map((index) => contour.segments[index]!)
  const handles = old.flatMap((segment) => segment.handles)
  if (handles.length === 0) return LINE
  const span = indices.flatMap((index) => listCurves(contour, index))
  const isCubic = old.some(({ kind }) => kind === 'cubic' || kind === 'other')
  const kind = isCubic ? 'cubic' : 'quadratic'
  const count = isCubic
    ? 2
    : Math.max(span.length - indices.length + 2, Math.ceil(span.length / 2) + 1)
  const start = span[0]![0]!
  // In one master the span may have no length at all.
  const places =
    searchSpan(span, { kind, count, turnOf }) ??
    Array.from({ length: count }, () => ({ x: start.x, y: start.y }))
  return {
    kind,
    handles: places.map((place, index) =>
      moveHandle(
        index === count - 1 && handles.length > count
          ? handles.at(-1)
          : handles[index],
        place
      )
    ),
    isChanged: true,
  }
}

type TurnReader = (curves: Curve[]) => [number, number]

// How much sharper than before a new segment meets its neighbours. A corner may
// turn as it likes.
const makeTurnReader = (contour: Contour, indices: number[]): TurnReader => {
  const { path, knots, segments } = contour
  const first = indices[0]!
  const last = indices.at(-1)!
  const count = knots.length
  const before = path.closed ? (first + count - 1) % count : first - 1
  const after = path.closed ? (last + 1) % count : last + 1
  const into = segments[before] && listCurves(contour, before).at(-1)
  const out = segments[after] && listCurves(contour, after)[0]
  const readChange = (old: number, turn: number) =>
    old > CORNER ? 0 : Math.max(0, turn - old)
  const oldStart = into && turnAt(into, listCurves(contour, first)[0]!)
  const oldEnd = out && turnAt(listCurves(contour, last).at(-1)!, out)
  return (curves) => [
    into ? readChange(oldStart!, turnAt(into, curves[0]!)) : 0,
    out ? readChange(oldEnd!, turnAt(curves.at(-1)!, out)) : 0,
  ]
}

const withoutHandles = (segment: Segment, nodeIds: Set<string>): Segment => {
  const kept = segment.handles.filter(({ id }) => !nodeIds.has(id))
  if (kept.length === segment.handles.length) return segment
  // One handle alone does not make a cubic curve.
  return segment.kind === 'quadratic' && kept.length > 0
    ? { kind: 'quadratic', handles: kept, isChanged: true }
    : LINE
}

// Returns null when nothing is left of the path.
export const deleteNodesKeepingShape = (
  contour: Contour,
  nodeIds: Set<string>
): PathData | null => {
  const { path, knots } = contour
  const kept = knots.flatMap(({ id }, index) =>
    nodeIds.has(id) ? [] : [index]
  )
  if (kept.length === 0) return null
  if (kept.length === 1 && knots.length > 1) {
    return { ...path, nodes: [knots[kept[0]!]!] }
  }
  const result: Contour = { path, knots: [], segments: [] }
  const changed: [number, number, Segment, TurnReader][] = []
  kept.forEach((from, index) => {
    result.knots.push(knots[from]!)
    if (!path.closed && index === kept.length - 1) return
    const to = kept[index + 1] ?? kept[0]! + knots.length
    if (to - from <= 1) {
      result.segments.push(withoutHandles(contour.segments[from]!, nodeIds))
      return
    }
    const indices = Array.from(
      { length: to - from },
      (_, step) => (from + step) % knots.length
    )
    const listTurns = makeTurnReader(contour, indices)
    const segment = joinSpan(contour, indices, (curves) => {
      const [atStart, atEnd] = listTurns(curves)
      return atStart + atEnd
    })
    result.segments.push(segment)
    changed.push([from, to % knots.length, segment, listTurns])
  })
  for (const [from, to, segment, listTurns] of changed) {
    if (segment.kind === 'line') continue
    const start = knots[from]!
    const end = knots[to]!
    const curves = listCurves(
      { path, knots: [start, end], segments: [segment] },
      0
    )
    const turns = listTurns(curves)
    ;[start, end].forEach(({ id }, index) => {
      if (turns[index]! <= SMOOTH) return
      result.knots = result.knots.map((knot) =>
        knot.id === id && knot.smooth ? { ...knot, smooth: false } : knot
      )
    })
  }
  return writeContour(result)
}
