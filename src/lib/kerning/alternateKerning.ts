import type { GlyphSelector } from '@/lib/openTypeFeatures'
import type { KerningGroup, KerningPair } from '@/domain'

type AlternatesByGlyph = ReadonlyMap<string, readonly string[]>

// The kerning of a glyph also has to be there for what replaces it in the font.
export const addAlternatesToGroups = (
  groups: KerningGroup[] | undefined,
  alternates: AlternatesByGlyph
) =>
  groups?.map((group) => ({
    ...group,
    glyphs: group.glyphs.flatMap((id) => [id, ...(alternates.get(id) ?? [])]),
  }))

export const addAlternatesToPairs = (
  pairs: KerningPair[],
  alternates: AlternatesByGlyph
) => {
  const listSelectors = (selector: GlyphSelector): GlyphSelector[] => [
    selector,
    ...(selector.kind === 'glyph'
      ? (alternates.get(selector.glyph) ?? []).map((glyph) => ({
          kind: 'glyph' as const,
          glyph,
        }))
      : []),
  ]
  return pairs.flatMap((pair) =>
    listSelectors(pair.left).flatMap((left) =>
      listSelectors(pair.right).map((right) =>
        left === pair.left && right === pair.right
          ? pair
          : { ...pair, left, right }
      )
    )
  )
}
