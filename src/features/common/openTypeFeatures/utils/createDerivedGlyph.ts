import type { FontData, GlyphData } from '@/domain'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import {
  makeCompositeGlyphFromComponents,
  makeEditableGlyphCopy,
} from '@/lib/openTypeFeatures/derivedGlyphs'
import { loadProjectGlyphGeometryClosure } from '@/lib/project/projectRepository'
import { useStore } from '@/store'

// Most outlines are not in memory outside the glyph editor.
const createFrom = async (
  sourceIds: string[],
  glyphId: string,
  build: (fontData: FontData) => GlyphData | null
): Promise<boolean> => {
  const { projectId, fontData } = useStore.getState()
  const missing = sourceIds.filter(
    (id) => fontData?.glyphs[id] && !isGlyphGeometryLoaded(fontData.glyphs[id])
  )
  const loaded =
    projectId && missing.length > 0
      ? await loadProjectGlyphGeometryClosure(projectId, missing)
      : []
  const current = useStore.getState()
  if (!current.fontData || current.projectId !== projectId) {
    return false
  }
  const glyphs = { ...current.fontData.glyphs }
  for (const glyph of loaded) {
    if (glyphs[glyph.id] && !isGlyphGeometryLoaded(glyphs[glyph.id])) {
      glyphs[glyph.id] = glyph
    }
  }
  const glyph = build({ ...current.fontData, glyphs })
  if (!glyph) {
    return false
  }
  current.insertGlyph(glyph)
  return Boolean(useStore.getState().fontData?.glyphs[glyphId])
}

export const createGlyphVariant = (sourceId: string, glyphId: string) =>
  createFrom([sourceId], glyphId, (fontData) =>
    makeEditableGlyphCopy(fontData, glyphId, sourceId)
  )

export const createLigatureGlyph = (componentIds: string[], glyphId: string) =>
  createFrom(componentIds, glyphId, (fontData) =>
    makeCompositeGlyphFromComponents(fontData, glyphId, componentIds)
  )
