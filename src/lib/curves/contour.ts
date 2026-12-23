import type { OnCurvePathNode, PathData, PathNode } from '@/domain'
import {
  generateId,
  getNodeSegmentType,
  isOnCurveNode,
} from '@/domain/glyphGeometry'
import type { Curve, Point } from '@/lib/curves/bezier'

export interface Segment {
  // 'other' has more handles than a cubic curve can, so it is left alone.
  kind: 'line' | 'cubic' | 'quadratic' | 'other'
  handles: PathNode[]
  isChanged?: boolean
}

// Segment n runs from knot n to the next one.
export interface Contour {
  path: PathData
  knots: OnCurvePathNode[]
  segments: Segment[]
}

const readKind = (handleCount: number, end: PathNode): Segment['kind'] => {
  if (handleCount === 0) return 'line'
  if (handleCount === 1 || getNodeSegmentType(end) === 'quadratic') {
    return 'quadratic'
  }
  return handleCount === 2 ? 'cubic' : 'other'
}

export const readContour = (path: PathData): Contour | null => {
  const { nodes, closed } = path
  const count = nodes.length
  let first = nodes.findIndex(isOnCurveNode)
  const knots: OnCurvePathNode[] = []
  const segments: Segment[] = []
  if (first < 0) {
    if (!closed || count < 2) return null
    // A TrueType contour may start halfway between two handles.
    const last = nodes[count - 1]!
    knots.push({
      id: generateId('node'),
      kind: 'oncurve',
      x: (last.x + nodes[0]!.x) / 2,
      y: (last.y + nodes[0]!.y) / 2,
      segmentType: 'quadratic',
      smooth: true,
    })
    return { path, knots, segments: [{ kind: 'quadratic', handles: nodes }] }
  }
  if (!closed && (first > 0 || !isOnCurveNode(nodes[count - 1]))) return null
  let handles: PathNode[] = []
  knots.push(nodes[first] as OnCurvePathNode)
  for (let step = 1; step <= (closed ? count : count - 1); step += 1) {
    first = (first + 1) % count
    const node = nodes[first]!
    if (!isOnCurveNode(node)) {
      handles.push(node)
      continue
    }
    segments.push({ kind: readKind(handles.length, node), handles })
    handles = []
    if (!closed || step < count) knots.push(node)
  }
  return { path, knots, segments }
}

export const writeContour = ({ path, knots, segments }: Contour): PathData => {
  const nodes = knots.flatMap((knot, index): PathNode[] => {
    const before =
      segments[index - 1] ?? (path.closed ? segments.at(-1) : undefined)
    const segmentType = before?.isChanged ? before.kind : 'other'
    return [
      segmentType === 'other' ? knot : { ...knot, segmentType },
      ...(segments[index]?.handles ?? []),
    ]
  })
  // UFO files may begin with the handles that lead to the first point.
  const leading = Math.max(0, path.nodes.findIndex(isOnCurveNode))
  const moved = path.closed
    ? Math.min(leading, segments.at(-1)?.handles.length ?? 0)
    : 0
  return {
    ...path,
    nodes: moved
      ? [...nodes.slice(-moved), ...nodes.slice(0, nodes.length - moved)]
      : nodes,
  }
}

export const nextKnot = ({ knots }: Contour, index: number) =>
  knots[(index + 1) % knots.length]!

// A quadratic segment meets halfway between two handles where no point is.
export const listCurves = (contour: Contour, index: number): Curve[] => {
  const start = contour.knots[index]!
  const end = nextKnot(contour, index)
  const { kind, handles } = contour.segments[index]!
  if (kind !== 'quadratic') {
    return [
      kind === 'other'
        ? [start, handles[0]!, handles.at(-1)!, end]
        : [start, ...handles, end],
    ]
  }
  let from: Point = start
  return handles.map((handle, handleIndex) => {
    const next = handles[handleIndex + 1]
    const to = next
      ? { x: (handle.x + next.x) / 2, y: (handle.y + next.y) / 2 }
      : end
    const curve = [from, handle, to]
    from = to
    return curve
  })
}

export const makeHandle = ({ x, y }: Point): PathNode => ({
  id: generateId('node'),
  x,
  y,
  kind: 'offcurve',
})

export const moveHandle = (
  handle: PathNode | undefined,
  to: Point
): PathNode => (handle ? { ...handle, x: to.x, y: to.y } : makeHandle(to))
