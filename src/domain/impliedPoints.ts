import {
  generateId,
  getNodeSegmentType,
  isOnCurveNode,
} from '@/domain/glyphGeometry'
import type { PathData, PathNode } from '@/domain/types'

// Whether each node is a handle of a quadratic segment. A contour may begin
// with handles, and TrueType has contours of nothing but handles.
export const listQuadraticHandles = ({ nodes, closed }: PathData) => {
  const first = nodes.find(isOnCurveNode)
  const result = nodes.map(() => false)
  let isQuadratic = first
    ? closed && getNodeSegmentType(first) === 'quadratic'
    : closed
  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    const node = nodes[index]!
    if (isOnCurveNode(node)) {
      isQuadratic = getNodeSegmentType(node) === 'quadratic'
    } else {
      result[index] = isQuadratic
    }
  }
  return result
}

// Adds the points halfway between two quadratic handles, where the curve
// passes though the file does not say so.
export const addImpliedPoints = (path: PathData): PathData => {
  const { nodes, closed } = path
  const count = nodes.length
  if (count < 2) return path
  const isHandle = nodes.map((node) => !isOnCurveNode(node))
  const hasNext = (index: number) => closed || index < count - 1
  const hasPair = isHandle.some(
    (value, index) => value && hasNext(index) && isHandle[(index + 1) % count]
  )
  if (!hasPair) return path
  const isQuadratic = listQuadraticHandles(path)
  if (!isQuadratic.some(Boolean)) return path
  return {
    ...path,
    nodes: nodes.flatMap((node, index): PathNode[] => {
      const next = nodes[(index + 1) % count]!
      return isQuadratic[index] &&
        hasNext(index) &&
        isHandle[(index + 1) % count]
        ? [
            node,
            {
              id: generateId('node'),
              kind: 'oncurve',
              x: (node.x + next.x) / 2,
              y: (node.y + next.y) / 2,
              segmentType: 'quadratic',
              smooth: true,
            },
          ]
        : [node]
    }),
  }
}
