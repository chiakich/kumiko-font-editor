import type {
  HarfBuzzFace,
  HarfBuzzFont,
} from '@/lib/openTypeFeatures/harfbuzzRuntime'

// Our own table, for fonts with more glyphs than CFF has names for. It is never
// part of an exported file.
export const GLYPH_NAMES_TABLE = 'KmkN'

export const makeGlyphNamer = (face: HarfBuzzFace, font: HarfBuzzFont) => {
  const table = face.reference_table(GLYPH_NAMES_TABLE)
  const names = table && new TextDecoder().decode(table).split('\n')
  return (glyphId: number) => names?.[glyphId] ?? font.glyphName(glyphId)
}
