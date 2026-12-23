import { useMemo } from 'react'
import { activeLayer, type GlyphData } from '@/domain'
import {
  getAllNodes,
  type NodePositionUpdate,
} from '@/features/common/transform/utils/transformGeometry'
import { showResizeNote } from '@/features/editor/resize/showResizeNote'
import {
  findSelectedPart,
  isWholeContour,
  readScaling,
  resizePart,
} from '@/lib/components/partResize'
import { getStroke } from '@/lib/strokes/stroke'
import { getKeepsStrokeWeight } from '@/lib/preferences/strokeWeightPreference'

export const useSelectionResize = (
  glyph: GlyphData | null,
  selectedNodeIds: string[],
  onMove: (updates: NodePositionUpdate[]) => void
) => {
  const { part, movingNodes, strokeIds } = useMemo(() => {
    const paths = glyph ? activeLayer(glyph).paths : []
    const selected = new Set(selectedNodeIds)
    const strokes = paths.filter(getStroke)
    return {
      strokeIds: new Set(
        strokes
          .filter((path) => isWholeContour(path, selected))
          .map(({ id }) => id)
      ),
      // The store draws strokes with a centre line anew by itself.
      part: findSelectedPart(
        paths.filter((path) => !getStroke(path)),
        selected
      ),
      // A double-click selects only the points of a contour.
      movingNodes: paths.flatMap((path) => {
        const nodes = getAllNodes([path])
        return isWholeContour(path, selected)
          ? nodes
          : nodes.filter(({ pathId, nodeId }) =>
              selected.has(`${pathId}:${nodeId}`)
            )
      }),
    }
  }, [glyph, selectedNodeIds])

  // Takes the plain updates, one for each moving node.
  const resizeSelection = (updates: NodePositionUpdate[]) => {
    if (!getKeepsStrokeWeight() || part.blocker || part.paths.length === 0) {
      onMove(updates)
      return
    }
    const { paths, note } = resizePart(
      part.paths,
      readScaling(
        movingNodes,
        updates.map(({ newPos }) => newPos)
      )
    )
    const resized = new Set(paths.map(({ id }) => id))
    onMove([
      ...updates.filter(({ pathId }) => !resized.has(pathId)),
      ...getAllNodes(paths).map(({ pathId, nodeId, x, y }) => ({
        pathId,
        nodeId,
        newPos: { x, y },
      })),
    ])
    showResizeNote(note)
  }

  return { part, movingNodes, strokeIds, resizeSelection }
}
