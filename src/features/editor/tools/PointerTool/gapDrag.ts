import { activeLayer } from '@/domain'
import { listComponentPaths } from '@/features/editor/tools/PointerTool/componentInk'
import { findSourceIdAtLocation } from '@/font/designspaceLocation'
import { makeGapFinder, type GapFinder } from '@/lib/spacing/gapSnap'
import type { PositionedGlyph } from '@/sceneView/SceneView'
import { useStore } from '@/store'

// Only for contours that are dragged as a whole, past others that stay.
export const startGapFinder = (
  positioned: PositionedGlyph | undefined,
  pointIndices: number[],
  // The originals stay then.
  isCopying = false
): GapFinder | undefined => {
  const { fontData, editLocation, activeMasterId } = useStore.getState()
  const glyph = fontData?.glyphs[positioned?.glyphId ?? '']
  if (!fontData || !glyph) return undefined
  const moving = new Set(
    pointIndices.map((index) => {
      const ref = positioned?.pointRefs?.[index]
      return `${ref?.pathId}:${ref?.nodeId}`
    })
  )
  const layer = activeLayer(glyph)
  const { paths } = layer
  const whole = paths.filter(({ id, nodes }) =>
    nodes.every((node) => moving.has(`${id}:${node.id}`))
  )
  const count = whole.reduce((sum, { nodes }) => sum + nodes.length, 0)
  const others = [
    ...paths.filter((path) => isCopying || !whole.includes(path)),
    ...listComponentPaths(
      layer,
      fontData,
      findSourceIdAtLocation(fontData, editLocation, activeMasterId)
    ),
  ]
  return count > 0 && count === moving.size && others.length > 0
    ? makeGapFinder(whole, others)
    : undefined
}
