export const DEFAULT_MAX_RESIDENT_GLYPH_GEOMETRY = 800

interface GlyphGeometryToEvictInput {
  loadedIds: ReadonlySet<string>
  accessByGlyphId: Record<string, number>
  dirtyGlyphIds?: string[]
  localDirtyGlyphIds?: string[]
  deletedGlyphIds?: string[]
  localDeletedGlyphIds?: string[]
  editorGlyphIds?: string[]
  selectedGlyphId?: string | null
  keepGlyphIds?: string[]
  maxLoadedGlyphs?: number
}

export const listGlyphGeometryToEvict = ({
  loadedIds,
  accessByGlyphId,
  dirtyGlyphIds = [],
  localDirtyGlyphIds = [],
  deletedGlyphIds = [],
  localDeletedGlyphIds = [],
  editorGlyphIds = [],
  selectedGlyphId = null,
  keepGlyphIds = [],
  maxLoadedGlyphs = DEFAULT_MAX_RESIDENT_GLYPH_GEOMETRY,
}: GlyphGeometryToEvictInput): string[] => {
  const overflow = loadedIds.size - maxLoadedGlyphs
  if (maxLoadedGlyphs < 1 || overflow <= 0) {
    return []
  }

  const protectedGlyphIds = new Set([
    ...dirtyGlyphIds,
    ...localDirtyGlyphIds,
    ...deletedGlyphIds,
    ...localDeletedGlyphIds,
    ...editorGlyphIds,
    ...keepGlyphIds,
  ])
  if (selectedGlyphId) {
    protectedGlyphIds.add(selectedGlyphId)
  }

  return [...loadedIds]
    .filter((glyphId) => !protectedGlyphIds.has(glyphId))
    .sort(
      (left, right) =>
        (accessByGlyphId[left] ?? 0) - (accessByGlyphId[right] ?? 0) ||
        left.localeCompare(right)
    )
    .slice(0, overflow)
}
