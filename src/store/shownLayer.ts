import type { FontData } from '@/domain'
import {
  findSourceIdAtLocation,
  getShownLayer,
} from '@/font/designspaceLocation'
import type { GlobalState } from '@/store/types'

// Edits go to a glyph's active layer, so it must be the one the canvas shows.
export const activateShownLayer = (
  state: Pick<
    GlobalState,
    'activeMasterId' | 'editLocation' | 'selectedGlyphId' | 'selectedLayerId'
  >,
  fontData: Pick<FontData, 'glyphs' | 'axes' | 'sources'> | null
) => {
  const glyph = fontData?.glyphs[state.selectedGlyphId ?? '']
  if (!fontData || !glyph) {
    return
  }
  const layer = getShownLayer(
    glyph,
    state.selectedLayerId,
    findSourceIdAtLocation(fontData, state.editLocation, state.activeMasterId)
  )
  if (layer && layer.id !== glyph.activeLayerId && glyph.layers?.[layer.id]) {
    fontData.glyphs[glyph.id] = { ...glyph, activeLayerId: layer.id }
  }
}
