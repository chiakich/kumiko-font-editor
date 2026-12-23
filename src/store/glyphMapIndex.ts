import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import type { GlyphData } from '@/domain'

type GlyphMap = Record<string, GlyphData>

interface GlyphMapIndex {
  count: number
  loadedIds: ReadonlySet<string>
}

const indexes = new WeakMap<GlyphMap, GlyphMapIndex>()

export const setGlyphMapIndex = (glyphs: GlyphMap, index: GlyphMapIndex) => {
  indexes.set(glyphs, index)
}

// Scanning a 20,000-glyph font on every load shows up as dropped frames.
export const getGlyphMapIndex = (glyphs: GlyphMap): GlyphMapIndex => {
  const known = indexes.get(glyphs)
  if (known) {
    return known
  }
  const ids = Object.keys(glyphs)
  const index = {
    count: ids.length,
    loadedIds: new Set(ids.filter((id) => isGlyphGeometryLoaded(glyphs[id]))),
  }
  if (Object.isFrozen(glyphs)) {
    indexes.set(glyphs, index)
  }
  return index
}
