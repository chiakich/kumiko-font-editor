import type { FontData, GlyphData, GlyphLayerData } from '@/domain'
import { getActiveLayer, getGlyphLayer } from '@/domain/glyphLayer'

// The layer that a draft belongs to; null when the glyph lacks this master.
export const getDraftLayer = (
  { sources }: Pick<FontData, 'sources'>,
  glyph: GlyphData,
  activeMasterId: string | null
): GlyphLayerData | null =>
  activeMasterId && Object.keys(sources ?? {}).length > 1
    ? getActiveLayer(glyph, activeMasterId)
    : getGlyphLayer(glyph, null)
