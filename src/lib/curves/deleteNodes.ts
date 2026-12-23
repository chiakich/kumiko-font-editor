import type { PathData } from '@/domain'
import { generateId } from '@/domain/glyphGeometry'
import { roundPoint, turnAt, type Curve } from '@/lib/curves/bezier'
import {
  listCurves,
  moveHandle,
  writeContour,
  type Contour,
  type Segment,
} from '@/lib/curves/contour'
import { searchSpan, toCurves } from '@/lib/curves/searchSpan'

const LINE: Segment = { kind: 'line', handles: [], isChanged: true }
const CORNER = 20
const SMOOTH = 5
const FLAT = 2.5
// A longer run of handles is slow to place and leaves no points to select.
const MAX_HANDLES = 4

type TurnReader = (curves: Curve[]) => [number, number]

// How much sharper than before a new segment meets its neighbours. A corner may
// turn as it likes.
const makeTurnReader = (
  before: Curve | undefined,
  span: Curve[],
  after: Curve | undefined
): TurnReader => {
  const readChange = (old: number, turn: number) =>
    old > CORNER ? 0 : Math.max(0, turn - old)
  const oldStart = before ? turnAt(before, span[0]!) : 0
  const oldEnd = after ? turnAt(span.at(-1)!, after) : 0
  return (curves) => [
    before ? readChange(oldStart, turnAt(before, curves[0]!)) : 0,
    after ? readChange(oldEnd, turnAt(curves.at(-1)!, after)) : 0,
  ]
}

// How many handles a run gets, piece by piece, and where the pieces end. All of
// it goes by the kinds and never by the shape, so that the same deletion in
// every master gives outlines that still fit each other.
const splitRun = (span: Curve[], segmentCount: number, isCubic: boolean) => {
  if (isCubic) return [{ span, count: 2 }]
  const countFor = (curves: number) => Math.ceil(curves / 2) + 1
  // Handles that had no point between them need none now.
  const count = span.length - segmentCount + 2
  if (countFor(span.length) <= Math.max(MAX_HANDLES, count)) {
    return [{ span, count: Math.max(count, countFor(span.length)) }]
  }
  const pieces = Math.ceil(span.length / (2 * (MAX_HANDLES - 1)))
  const rounded = span.map((curve) => [
    roundPoint(curve[0]!),
    ...curve.slice(1, -1),
    roundPoint(curve.at(-1)!),
  ])
  return Array.from({ length: pieces }, (_, index) => {
    const part = rounded.slice(
      Math.round((index * span.length) / pieces),
      Math.round(((index + 1) * span.length) / pieces)
    )
    return { span: part, count: countFor(part.length) }
  })
}

// The points and segments that take the place of a run of segments, and how
// much sharper the outline turns at its two ends.
const joinRun = (contour: Contour, indices: number[]) => {
  const { path, knots, segments } = contour
  const old = indices.map((index) => segments[index]!)
  const handles = old.flatMap((segment) => segment.handles)
  if (handles.length === 0) {
    return { knots: [], segments: [LINE], turns: [0, 0] }
  }
  const isCubic = old.some(({ kind }) => kind === 'cubic' || kind === 'other')
  const kind = isCubic ? 'cubic' : 'quadratic'
  const wrap = (index: number) =>
    path.closed ? (index + knots.length) % knots.length : index
  const before = wrap(indices[0]! - 1)
  const after = wrap(indices.at(-1)! + 1)
  const pieces = splitRun(
    indices.flatMap((index) => listCurves(contour, index)),
    indices.length,
    isCubic
  )
  const turns: [number, number] = [0, 0]
  const fitted = pieces.map(({ span, count }, index) => {
    const listTurns = makeTurnReader(
      pieces[index - 1]?.span.at(-1) ??
        (segments[before] && listCurves(contour, before).at(-1)),
      span,
      pieces[index + 1]?.span[0] ??
        (segments[after] && listCurves(contour, after)[0])
    )
    const found = searchSpan(span, {
      kind,
      count,
      turnOf: (curves) => {
        const [atStart, atEnd] = listTurns(curves)
        return atStart + atEnd
      },
    })
    const start = span[0]![0]!
    // In one master the span may have no length at all.
    const places =
      found ?? Array.from({ length: count }, () => ({ x: start.x, y: start.y }))
    const curves = toCurves(kind, start, places, span.at(-1)!.at(-1)!)
    const [atStart, atEnd] = found ? listTurns(curves) : [0, 0]
    if (index === 0) turns[0] = atStart
    if (index === pieces.length - 1) turns[1] = atEnd
    return { places, curves }
  })
  const total = fitted.reduce((sum, { places }) => sum + places.length, 0)
  let used = 0
  const takeHandle = () => {
    used += 1
    // The last handle stays the last one.
    return used === total && handles.length > total
      ? handles.at(-1)
      : handles[used - 1]
  }
  return {
    knots: fitted.slice(1).map(({ curves }, index) => {
      const { x, y } = curves[0]![0]!
      return {
        id: generateId('node'),
        kind: 'oncurve' as const,
        x,
        y,
        segmentType: 'quadratic' as const,
        smooth: turnAt(fitted[index]!.curves.at(-1)!, curves[0]!) <= FLAT,
      }
    }),
    segments: fitted.map(
      ({ places }): Segment => ({
        kind,
        handles: places.map((place) => moveHandle(takeHandle(), place)),
        isChanged: true,
      })
    ),
    turns,
  }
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
  const corners = new Set<string>()
  kept.forEach((from, index) => {
    result.knots.push(knots[from]!)
    if (!path.closed && index === kept.length - 1) return
    const to = kept[index + 1] ?? kept[0]! + knots.length
    if (to - from <= 1) {
      result.segments.push(withoutHandles(contour.segments[from]!, nodeIds))
      return
    }
    const joined = joinRun(
      contour,
      Array.from(
        { length: to - from },
        (_, step) => (from + step) % knots.length
      )
    )
    result.knots.push(...joined.knots)
    result.segments.push(...joined.segments)
    if (joined.turns[0]! > SMOOTH) corners.add(knots[from]!.id)
    if (joined.turns[1]! > SMOOTH) corners.add(knots[to % knots.length]!.id)
  })
  result.knots = result.knots.map((knot) =>
    knot.smooth && corners.has(knot.id) ? { ...knot, smooth: false } : knot
  )
  return writeContour(result)
}
