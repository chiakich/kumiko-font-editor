import type { GdefState, LigatureCaret } from '@/lib/openTypeFeatures/types'

// GDEF may only name glyphs that are in the font.
export const keepGdefGlyphs = (
  gdef: GdefState | null,
  // Returns the same list when all of it can stay.
  keepGlyphs: (glyphs: string[]) => string[]
): GdefState | null => {
  if (!gdef) {
    return null
  }
  let hasChanged = false
  const note = <T>(before: T[], after: T[]) => {
    hasChanged ||= after !== before
    return after
  }
  const keepIds = (ids: string[]) => note(ids, keepGlyphs(ids))
  const isWhole = ({ glyph }: LigatureCaret) => keepGlyphs([glyph]).length > 0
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
      ligatureCarets: ligatureCarets.every(isWhole)
        ? ligatureCarets
        : note(ligatureCarets, ligatureCarets.filter(isWhole)),
    }),
  }
  return hasChanged ? next : gdef
}
