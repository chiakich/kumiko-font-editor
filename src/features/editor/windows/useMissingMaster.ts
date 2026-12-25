import type { GlyphData } from '@/domain'
import {
  findSourceIdAtLocation,
  getGlyphMasterLayerForSource,
} from '@/font/designspaceLocation'
import { useStore } from '@/store'

// The master that the axes are on, null between masters.
export const useMasterAtAxes = () =>
  useStore((state) =>
    state.isDesignspaceScrubbing
      ? null
      : findSourceIdAtLocation(
          state.fontData,
          state.editLocation,
          state.activeMasterId
        )
  )

// It is shown there, but nothing can be drawn until it has a layer.
export const useMissingMaster = (glyph: GlyphData) => {
  const masterId = useMasterAtAxes()
  return glyph.layers && !getGlyphMasterLayerForSource(glyph, masterId)
    ? masterId
    : null
}
