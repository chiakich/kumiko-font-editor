import { isDraft, original } from 'immer'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import type { GlyphData } from '@/domain'

export const DEFAULT_MAX_RESIDENT_GLYPH_GEOMETRY = 800

interface EvictGlyphGeometryInput {
  glyphs: Record<string, GlyphData>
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

export const evictGlyphGeometry = ({
  glyphs,
  accessByGlyphId,
  dirtyGlyphIds = [],
  localDirtyGlyphIds = [],
  deletedGlyphIds = [],
  localDeletedGlyphIds = [],
  editorGlyphIds = [],
  selectedGlyphId = null,
  keepGlyphIds = [],
  maxLoadedGlyphs = DEFAULT_MAX_RESIDENT_GLYPH_GEOMETRY,
}: EvictGlyphGeometryInput) => {
  if (maxLoadedGlyphs < 1) {
    return []
  }

  const keepIds = new Set(keepGlyphIds)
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

  // Reading every glyph through the draft would create a proxy for each; what
  // this action itself just loaded is in keepGlyphIds.
  const settledGlyphs = isDraft(glyphs) ? (original(glyphs) ?? {}) : glyphs
  const loadedGlyphs = [
    ...Object.values(settledGlyphs).filter(
      (glyph) => isGlyphGeometryLoaded(glyph) && !keepIds.has(glyph.id)
    ),
    ...[...keepIds]
      .map((glyphId) => glyphs[glyphId])
      .filter(isGlyphGeometryLoaded),
  ]
  const overflow = loadedGlyphs.length - maxLoadedGlyphs
  if (overflow <= 0) {
    return []
  }

  const evictionCandidates = loadedGlyphs
    .filter((glyph) => !protectedGlyphIds.has(glyph.id))
    .sort((left, right) => {
      const accessDelta =
        (accessByGlyphId[left.id] ?? 0) - (accessByGlyphId[right.id] ?? 0)
      return accessDelta || left.id.localeCompare(right.id)
    })
    .slice(0, overflow)

  for (const { id } of evictionCandidates) {
    const glyph = glyphs[id]!
    delete glyph.layers
    glyph.activeLayerId = null
    delete accessByGlyphId[glyph.id]
  }

  return evictionCandidates.map((glyph) => glyph.id)
}
