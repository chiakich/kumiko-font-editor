import { getNodeSegmentType, isOffCurveNode, type PathData } from '@/domain'
import {
  startShapeKeeping,
  type OutlineContour,
} from '@/features/editor/shapeKeeping/shapeKeeping'
import type { Point } from '@/lib/curves/bezier'
import type { OutlinePoint } from '@/lib/curves/followMove'
import { getStroke } from '@/lib/strokes/stroke'

interface Nudge {
  // Tells the layer from all others.
  layerKey: string
  paths: PathData[]
  // As path:node.
  movedKeys: string[]
  selectedKeys: string[]
  by: Point
}

const listOutlinePoints = ({ nodes }: PathData): OutlinePoint[] => {
  // The kind is told by the point after the handles.
  let isQuadratic =
    getNodeSegmentType(nodes.find((node) => !isOffCurveNode(node))) ===
    'quadratic'
  return nodes
    .toReversed()
    .map((node) => {
      const { x, y } = node
      if (isOffCurveNode(node)) return { x, y, isHandle: true, isQuadratic }
      isQuadratic = getNodeSegmentType(node) === 'quadratic'
      return { x, y, isHandle: false, smooth: Boolean(node.smooth) }
    })
    .toReversed()
}

export const nudgeNodes = ({
  layerKey,
  paths,
  movedKeys,
  selectedKeys,
  by,
}: Nudge) => {
  const moved = new Set(movedKeys)
  const selected = new Set(selectedKeys)
  const refs = paths.flatMap(({ id, nodes }) =>
    nodes.map((node) => ({ pathId: id, node, key: `${id}:${node.id}` }))
  )
  const contours: OutlineContour[] = []
  let first = 0
  paths.forEach((path, pathIndex) => {
    const { closed, id, nodes } = path
    const count = nodes.filter((node) => moved.has(`${id}:${node.id}`)).length
    // Strokes are drawn from their centre line.
    if (count > 0 && count < nodes.length && !getStroke(path)) {
      contours.push({
        key: `${layerKey}/${id}`,
        pathIndex,
        first,
        closed,
        points: listOutlinePoints(path),
      })
    }
    first += nodes.length
  })
  const keeping = startShapeKeeping({
    contours,
    listPaths: () => paths,
    isMoving: (index) => moved.has(refs[index]!.key),
    isChosen: (index) => selected.has(refs[index]!.key),
  })
  const shaped = keeping?.place(by, false)
  keeping?.remember(by, false)
  return refs.flatMap(({ pathId, node, key }, index) => {
    const place = shaped?.get(index)
    return place || moved.has(key)
      ? [
          {
            pathId,
            nodeId: node.id,
            newPos: place
              ? { x: place.x, y: place.y }
              : { x: node.x + by.x, y: node.y + by.y },
          },
        ]
      : []
  })
}
