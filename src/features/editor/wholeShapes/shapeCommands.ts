import { useMemo } from 'react'
import { activeLayer, type GlyphData, type PathData } from '@/domain'
import { readBlockSelection } from '@/features/common/transform/utils/contourBlocks'
import {
  getLockedPathIds,
  useLockedPathIds,
} from '@/features/editor/locks/contourLocks'
import { useStore } from '@/store'

// Outlines with their holes. Empty when single points are selected too.
const listWholeShapes = (
  glyph: GlyphData | null | undefined,
  selectedNodeIds: string[],
  lockedPathIds: ReadonlySet<string>
): PathData[] => {
  if (!glyph || selectedNodeIds.length === 0) return []
  const { blocks, points } = readBlockSelection(
    activeLayer(glyph).paths,
    selectedNodeIds,
    lockedPathIds
  )
  return points.length > 0 ? [] : blocks.flatMap(({ paths }) => paths)
}

export const useHasWholeShapes = (glyph: GlyphData | null) => {
  const selectedNodeIds = useStore((state) => state.selectedNodeIds)
  const lockedPathIds = useLockedPathIds(glyph)
  return useMemo(
    () => listWholeShapes(glyph, selectedNodeIds, lockedPathIds).length > 0,
    [glyph, lockedPathIds, selectedNodeIds]
  )
}

const COPY_STEP = 0.04

export const duplicateSelection = (glyphId: string) => {
  const { fontData, selectedNodeIds, duplicatePaths } = useStore.getState()
  const glyph = fontData?.glyphs[glyphId]
  const shapes = listWholeShapes(
    glyph,
    selectedNodeIds,
    getLockedPathIds(glyph)
  )
  const step = Math.round((fontData?.unitsPerEm ?? 1000) * COPY_STEP)
  duplicatePaths(
    glyphId,
    shapes.map(({ id }) => id),
    { x: step, y: -step }
  )
}
