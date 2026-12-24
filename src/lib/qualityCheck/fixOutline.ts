import type { PathData, PathNode } from '@/domain'
import {
  getNodeSegmentType,
  isOnCurveNode,
  reverseNodes,
} from '@/domain/glyphGeometry'
import { distance } from '@/lib/curves/bezier'
import { readContour, writeContour, type Contour } from '@/lib/curves/contour'
import {
  listOutlineFaults,
  withoutRepeatedStart,
  type OutlineFault,
} from '@/lib/qualityCheck/outlineFaults'
import { keepStroke } from '@/lib/strokes/reshapeStroke'

const closeContour = (path: PathData, isTouching: boolean): PathData => {
  const [first, ...rest] = path.nodes
  const last = rest.at(-1)
  if (!isOnCurveNode(first) || !isOnCurveNode(last)) return path
  return {
    ...path,
    closed: true,
    nodes: isTouching
      ? [
          { ...first, segmentType: getNodeSegmentType(last) },
          ...rest.slice(0, -1),
        ]
      : [{ ...first, segmentType: 'line' }, ...rest],
  }
}

const dropKnot = (contour: Contour, knot: number, segment: number) => {
  const before = (segment || contour.segments.length) - 1
  return {
    ...contour,
    knots: contour.knots.toSpliced(knot, 1),
    // The point that stays may be reached by another kind of segment now.
    segments: contour.segments
      .with(before, { ...contour.segments[before]!, isChanged: true })
      .toSpliced(segment, 1),
  }
}

const findKnot = (path: PathData, nodeId: string) => {
  const isFirst = path.nodes.find(isOnCurveNode)?.id === nodeId
  const contour = readContour(isFirst ? withoutRepeatedStart(path) : path)
  const index = contour?.knots.findIndex(({ id }) => id === nodeId) ?? -1
  return contour && index >= 0 ? { contour, index } : null
}

const mergeDoubledPoint = (path: PathData, nodeId: string) => {
  const found = findKnot(path, nodeId)
  if (!found) return null
  const { contour, index } = found
  const next = (index + 1) % contour.knots.length
  // A file may refer to a point by its name.
  const gone = contour.knots[next]!.name ? index : next
  return writeContour(dropKnot(contour, gone, index))
}

const cutSpike = (path: PathData, nodeId: string) => {
  const found = findKnot(path, nodeId)
  if (!found) return null
  const { contour, index } = found
  const cut = dropKnot(contour, index, index)
  const count = cut.knots.length
  const before = (index - 1 + count) % count
  const after = index % count
  return writeContour(
    count > 3 && distance(cut.knots[before]!, cut.knots[after]!) === 0
      ? dropKnot(cut, after, before)
      : cut
  )
}

const straighten = (
  paths: PathData[],
  path: PathData,
  { nodeId, isUpright }: OutlineFault
) => {
  const nodes = path.nodes
  const from = nodes.findIndex(({ id }) => id === nodeId)
  const step = nodes.slice(from + 1).findIndex(isOnCurveNode)
  const to = step < 0 ? nodes.findIndex(isOnCurveNode) : from + 1 + step
  const axis = isUpright ? 'x' : 'y'
  const [start, end] = [nodes[from], nodes[to]]
  if (!start || !end) return null
  // The level that more points are on is the one that was meant.
  const count = (level: number) =>
    paths.reduce(
      (sum, one) =>
        sum + one.nodes.filter((node) => node[axis] === level).length,
      0
    )
  const level = count(end[axis]) > count(start[axis]) ? end[axis] : start[axis]
  // The first point can be there again where the contour ends.
  const isMoved = (node: PathNode) =>
    distance(node, start) === 0 || distance(node, end) === 0
  return {
    ...path,
    nodes: nodes.map((node) =>
      isMoved(node) ? { ...node, [axis]: level } : node
    ),
  }
}

const changePath = (paths: PathData[], path: PathData, fault: OutlineFault) => {
  switch (fault.kind) {
    case 'open':
      return closeContour(path, fault.isTouching)
    case 'doubledPoint':
      return mergeDoubledPoint(path, fault.nodeId!)
    case 'spike':
      return cutSpike(path, fault.nodeId!)
    case 'covered':
      return keepStroke(path, reverseNodes(path.nodes, path.closed))
    case 'nearLevel':
      return straighten(paths, path, fault)
    default:
      return null
  }
}

// Gives the same paths back where the fault is not to be found, as a line can
// be level in one master and not in another.
export const fixOutlineFault = (
  paths: PathData[],
  fault: OutlineFault,
  unitsPerEm: number
): PathData[] => {
  const isHere = listOutlineFaults(paths, [], unitsPerEm).some(
    ({ id, canFix }) => id === fault.id && (canFix || fault.kind === 'open')
  )
  if (!isHere || !fault.canFix) return paths
  if (fault.kind === 'scrap' || fault.kind === 'doubledContour') {
    return paths.filter(({ id }) => id !== fault.pathId)
  }
  return paths.map((path) =>
    path.id === fault.pathId ? (changePath(paths, path, fault) ?? path) : path
  )
}
