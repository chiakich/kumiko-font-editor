import type { PathData } from '@/domain'
import {
  listCurves,
  moveHandle,
  writeContour,
  type Contour,
  type Segment,
} from '@/lib/curves/contour'
import { fitCubicToSpan, fitQuadraticToSpan } from '@/lib/curves/fitSpan'

const LINE: Segment = { kind: 'line', handles: [], isChanged: true }

// Goes by the kinds of the segments and never by the shape, so that the same
// deletion in every master gives outlines that still fit each other.
const joinSpan = (contour: Contour, indices: number[]): Segment => {
  const segments = indices.map((index) => contour.segments[index]!)
  const handles = segments.flatMap((segment) => segment.handles)
  if (handles.length === 0) return LINE
  const isQuadratic = segments.every(
    ({ kind }) => kind === 'line' || kind === 'quadratic'
  )
  // This contour already leaves out the points halfway between two handles.
  if (isQuadratic && segments.some((segment) => segment.handles.length > 1)) {
    return { kind: 'quadratic', handles, isChanged: true }
  }
  const span = indices.flatMap((index) => listCurves(contour, index))
  const fit = isQuadratic ? fitQuadraticToSpan(span) : fitCubicToSpan(span)
  return fit
    ? {
        kind: isQuadratic ? 'quadratic' : 'cubic',
        handles: fit.curve
          .slice(1, -1)
          .map((point, index) =>
            moveHandle(index === 0 ? handles[0] : handles.at(-1), point)
          ),
        isChanged: true,
      }
    : LINE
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
  const segments = (path.closed ? kept : kept.slice(0, -1)).map(
    (from, index) => {
      const to = kept[index + 1] ?? kept[0]! + knots.length
      if (to - from <= 1)
        return withoutHandles(contour.segments[from]!, nodeIds)
      return joinSpan(
        contour,
        Array.from(
          { length: to - from },
          (_, step) => (from + step) % knots.length
        )
      )
    }
  )
  return writeContour({
    path,
    knots: kept.map((index) => knots[index]!),
    segments,
  })
}
