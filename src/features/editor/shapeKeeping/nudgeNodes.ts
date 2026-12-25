import { isOffCurveNode, type PathData } from '@/domain'
import {
  startShapeKeeping,
  type OutlineContour,
} from '@/features/editor/shapeKeeping/shapeKeeping'
import type { Point } from '@/lib/curves/bezier'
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
  for (const path of paths) {
    const { closed, id, nodes } = path
    const count = nodes.filter((node) => moved.has(`${id}:${node.id}`)).length
    // Strokes are drawn from their centre line.
    if (count > 0 && count < nodes.length && !getStroke(path)) {
      contours.push({
        key: `${layerKey}/${id}`,
        first,
        closed,
        points: nodes.map((node) => ({
          x: node.x,
          y: node.y,
          isHandle: isOffCurveNode(node),
          smooth: !isOffCurveNode(node) && Boolean(node.smooth),
        })),
      })
    }
    first += nodes.length
  }
  const keeping = startShapeKeeping(
    contours,
    (index) => moved.has(refs[index]!.key),
    (index) => selected.has(refs[index]!.key)
  )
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
