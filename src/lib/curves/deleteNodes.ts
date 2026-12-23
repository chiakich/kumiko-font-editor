import type { PathData } from '@/domain'
import { generateId } from '@/domain/glyphGeometry'
import {
  listCurves,
  moveHandle,
  writeContour,
  type Contour,
  type Segment,
} from '@/lib/curves/contour'
import { fitQuadraticsToSpan, searchCubicForSpan } from '@/lib/curves/fitSpan'

const LINE: Segment = { kind: 'line', handles: [], isChanged: true }

// The points and segments that take the place of a run of segments. How many
// goes by the kinds and never by the shape, so that the same deletion in every
// master gives outlines that still fit each other.
const joinSpan = (contour: Contour, indices: number[]) => {
  const old = indices.map((index) => contour.segments[index]!)
  const handles = old.flatMap((segment) => segment.handles)
  if (handles.length === 0) return { knots: [], segments: [LINE] }
  const span = indices.flatMap((index) => listCurves(contour, index))
  if (old.some(({ kind }) => kind === 'cubic' || kind === 'other')) {
    const fit = searchCubicForSpan(span)
    const segment = fit && {
      kind: 'cubic' as const,
      handles: fit.curve
        .slice(1, -1)
        .map((point, index) =>
          moveHandle(index === 0 ? handles[0] : handles.at(-1), point)
        ),
      isChanged: true,
    }
    return { knots: [], segments: [segment ?? LINE] }
  }
  // One quadratic curve cannot follow a long run, and several need real points
  // between them: the binary export drops all handles but the first.
  const count = Math.max(
    span.length - indices.length + 1,
    Math.ceil(span.length / 2)
  )
  const curves = fitQuadraticsToSpan(span, count)
  return {
    knots: curves.slice(0, -1).map((curve) => {
      const { x, y } = curve.at(-1)!
      return {
        id: generateId('node'),
        kind: 'oncurve' as const,
        x,
        y,
        segmentType: 'quadratic' as const,
        smooth: true,
      }
    }),
    segments: curves.map(
      ([, handle], index): Segment => ({
        kind: 'quadratic',
        handles: [moveHandle(handles[index], handle!)],
        isChanged: true,
      })
    ),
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
  kept.forEach((from, index) => {
    result.knots.push(knots[from]!)
    if (!path.closed && index === kept.length - 1) return
    const to = kept[index + 1] ?? kept[0]! + knots.length
    if (to - from <= 1) {
      result.segments.push(withoutHandles(contour.segments[from]!, nodeIds))
      return
    }
    const joined = joinSpan(
      contour,
      Array.from(
        { length: to - from },
        (_, step) => (from + step) % knots.length
      )
    )
    result.knots.push(...joined.knots)
    result.segments.push(...joined.segments)
  })
  return writeContour(result)
}
