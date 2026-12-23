import { useMemo } from 'react'
import { activeLayer, type GlyphData } from '@/domain'
import {
  getAllNodes,
  type NodePositionUpdate,
  type SelectionNode,
} from '@/features/common/transform/utils/transformGeometry'
import { showResizeNote } from '@/features/editor/resize/showResizeNote'
import { findSelectedPart, moveWholePart } from '@/lib/components/partResize'
import { getKeepsStrokeWeight } from '@/lib/preferences/strokeWeightPreference'

export const useSelectionResize = (
  glyph: GlyphData | null,
  selectedNodeIds: string[],
  selectedNodes: SelectionNode[],
  onMove: (updates: NodePositionUpdate[]) => void
) => {
  const part = useMemo(
    () =>
      findSelectedPart(glyph ? activeLayer(glyph).paths : [], selectedNodeIds),
    [glyph, selectedNodeIds]
  )

  // Takes the plain updates, one for each selected node.
  const resizeSelection = (updates: NodePositionUpdate[]) => {
    const moved = moveWholePart(
      part,
      selectedNodes,
      updates.map(({ newPos }) => newPos),
      getKeepsStrokeWeight()
    )
    if (!moved) {
      onMove(updates)
      return
    }
    onMove(
      getAllNodes(moved.paths).map(({ pathId, nodeId, x, y }) => ({
        pathId,
        nodeId,
        newPos: { x, y },
      }))
    )
    showResizeNote(moved.note)
  }

  return { part, resizeSelection }
}
