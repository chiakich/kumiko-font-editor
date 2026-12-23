import type { FontData, GlyphData, GlyphLayerData } from '@/domain'
import { getActiveLayer, getGlyphLayer } from '@/domain/glyphLayer'
import { listGlyphLayers } from '@/domain/glyphLayerOps'

const isMaster = ({ type }: GlyphLayerData) => (type ?? 'master') === 'master'

// The layer that a draft belongs to; null when the glyph lacks this master.
export const getDraftLayer = (
  { sources }: Pick<FontData, 'sources'>,
  glyph: GlyphData,
  activeMasterId: string | null
): GlyphLayerData | null => {
  if (activeMasterId && Object.keys(sources ?? {}).length > 1) {
    return getActiveLayer(glyph, activeMasterId)
  }
  const active = getGlyphLayer(glyph, null)
  return active && isMaster(active)
    ? active
    : (listGlyphLayers(glyph).find(isMaster) ?? active)
}
