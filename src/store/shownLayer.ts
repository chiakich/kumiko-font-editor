import type { FontData, GlyphLayerData } from '@/domain'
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

// Switching master is font-wide, any other layer belongs to the glyph alone.
export const showMaster = (state: GlobalState, id: string | null) => {
  state.activeMasterId = id
  const source = id ? state.fontData?.sources?.[id] : null
  state.editLocation = source ? { ...source.location } : {}
  if (id) {
    showGlyphLayer(state, id)
  }
}

export const showGlyphLayer = (state: GlobalState, id: string | null) => {
  state.selectedLayerId = id
  state.selectedNodeIds = []
  state.selectedSegment = null
  state.selectedGuideline = null
  activateShownLayer(state, state.fontData)
}

export const masterIdOf = (layer: GlyphLayerData) =>
  (layer.type ?? 'master') === 'master'
    ? (layer.associatedMasterId ?? layer.id)
    : null

export const showLayer = (state: GlobalState, layer: GlyphLayerData) => {
  const masterId = masterIdOf(layer)
  if (masterId && state.fontData?.sources?.[masterId]) {
    showMaster(state, masterId)
  } else {
    showGlyphLayer(state, layer.id)
  }
}
