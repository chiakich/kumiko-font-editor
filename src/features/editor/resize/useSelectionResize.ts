import { useMemo } from 'react'
import { activeLayer, type GlyphData } from '@/domain'
import {
  getAllNodes,
  type NodePositionUpdate,
} from '@/features/common/transform/utils/transformGeometry'
import {
  carryHandles,
  listAttachedHandleKeys,
} from '@/features/editor/shapeKeeping/movingNodes'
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
  const { part, movingNodes } = useMemo(() => {
    const paths = glyph ? activeLayer(glyph).paths : []
    const selected = new Set(selectedNodeIds)
    return {
      // The store draws strokes with a centre line anew by itself.
      part: findSelectedPart(
        paths.filter((path) => !getStroke(path)),
        selected
      ),
      // A double-click selects only the points of a contour.
      movingNodes: paths.flatMap((path) => {
        const nodes = getAllNodes([path])
        if (isWholeContour(path, selected)) return nodes
        const attached = new Set(listAttachedHandleKeys(path, selected))
        return nodes.filter(({ pathId, nodeId }) => {
          const key = `${pathId}:${nodeId}`
          return selected.has(key) || attached.has(key)
        })
      }),
    }
  }, [glyph, selectedNodeIds])

  const carry = (updates: NodePositionUpdate[]) =>
    carryHandles(
      glyph ? activeLayer(glyph).paths : [],
      new Set(selectedNodeIds),
      updates
    )

  // Takes the plain updates, one for each moving node.
  const resizeSelection = (updates: NodePositionUpdate[]) => {
    if (!getKeepsStrokeWeight() || part.blocker || part.paths.length === 0) {
      onMove(carry(updates))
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
      ...carry(updates).filter(({ pathId }) => !resized.has(pathId)),
      ...getAllNodes(paths).map(({ pathId, nodeId, x, y }) => ({
        pathId,
        nodeId,
        newPos: { x, y },
      })),
    ])
    showResizeNote(note)
  }

  return { part, movingNodes, resizeSelection, carry }
}
