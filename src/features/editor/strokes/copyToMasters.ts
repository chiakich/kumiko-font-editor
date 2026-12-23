import { activeLayer, getActiveLayerId, type GlyphData } from '@/domain'
import {
  keyOfMaster,
  loadFontWeights,
} from '@/features/editor/strokes/fontWeight'
import { isMasterLayer } from '@/lib/glyph/masterLayers'
import type { StrokeWeight } from '@/lib/strokes/strokeDefaults'
import { useStore } from '@/store'

export const listOtherMasterLayers = (glyph: GlyphData) =>
  isMasterLayer(activeLayer(glyph))
    ? Object.values(glyph.layers ?? {}).filter(
        (layer) => layer.id !== getActiveLayerId(glyph) && isMasterLayer(layer)
      )
    : []

const NO_CHANGE: StrokeWeight = { x: 1, y: 1 }

// Thicker in a bold master and thinner in a light one, as its characters are.
export const copyToMasters = async (glyph: GlyphData, pathIds: string[]) => {
  const weights = await loadFontWeights()
  const own =
    weights[keyOfMaster(activeLayer(glyph).associatedMasterId ?? null)]
  const ratios = Object.fromEntries(
    listOtherMasterLayers(glyph).map(({ id, associatedMasterId }) => {
      const other = weights[keyOfMaster(associatedMasterId ?? null)]
      return [
        id,
        own && other ? { x: other.x / own.x, y: other.y / own.y } : NO_CHANGE,
      ]
    })
  )
  useStore
    .getState()
    .copyStrokes(glyph.id, getActiveLayerId(glyph), pathIds, ratios)
}
