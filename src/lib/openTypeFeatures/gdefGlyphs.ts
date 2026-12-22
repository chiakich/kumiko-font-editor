import type { GdefState } from '@/lib/openTypeFeatures/types'

// GDEF may only name glyphs that are in the font.
export const keepGdefGlyphs = (
  gdef: GdefState | null,
  isKept: (glyphId: string) => boolean
): GdefState | null => {
  if (!gdef) {
    return null
  }
  let hasChanged = false
  const keep = <T>(items: T[], getGlyph: (item: T) => string) => {
    const kept = items.filter((item) => isKept(getGlyph(item)))
    if (kept.length === items.length) return items
    hasChanged = true
    return kept
  }
  const keepIds = (ids: string[]) => keep(ids, (id) => id)
  const { glyphClasses, markGlyphSets, markAttachClasses, ligatureCarets } =
    gdef
  const next: GdefState = {
    ...gdef,
    ...(glyphClasses && {
      glyphClasses: Object.fromEntries(
        Object.entries(glyphClasses).map(([kind, ids]) => [
          kind,
          ids && keepIds(ids),
        ])
      ),
    }),
    ...(markGlyphSets && {
      markGlyphSets: markGlyphSets.map((set) => ({
        ...set,
        glyphs: keepIds(set.glyphs),
      })),
    }),
    ...(markAttachClasses && {
      markAttachClasses: markAttachClasses.map((set) => ({
        ...set,
        glyphs: keepIds(set.glyphs),
      })),
    }),
    ...(ligatureCarets && {
      ligatureCarets: keep(ligatureCarets, (caret) => caret.glyph),
    }),
  }
  return hasChanged ? next : gdef
}
