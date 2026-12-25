import type { FontData } from '@/domain'
import { getGlyphUnicodeChar } from '@/lib/glyph/glyphUnicode'

export const buildGlyphIdByCharacter = (fontData: FontData | null) => {
  const entries = new Map<string, string>()
  if (!fontData) {
    return entries
  }

  for (const glyph of Object.values(fontData.glyphs)) {
    const character = getGlyphUnicodeChar(glyph)
    if (!character) continue
    if (!entries.has(character)) {
      entries.set(character, glyph.id)
    }
  }

  return entries
}
