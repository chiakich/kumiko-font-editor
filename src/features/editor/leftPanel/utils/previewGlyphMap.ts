import type { GlyphData } from '@/domain'

const NO_GLYPHS: Record<string, GlyphData> = {}

// Any edit replaces the glyph map, but only composites draw other glyphs.
export const getPreviewGlyphMap = (
  glyph: GlyphData | null,
  glyphMap: Record<string, GlyphData>
) =>
  Object.values(glyph?.layers ?? {}).some(
    (layer) => layer.componentRefs.length > 0
  )
    ? glyphMap
    : NO_GLYPHS
