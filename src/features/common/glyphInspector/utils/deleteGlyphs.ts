import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import { loadProjectGlyphGeometryClosure } from '@/lib/project/projectRepository'
import { useStore } from '@/store'

// Saving the deletion removes the stored outlines, so undo needs them in memory.
export const deleteGlyphsWithUndo = async (glyphIds: string[]) => {
  const { projectId, fontData, hydrateGlyphGeometry } = useStore.getState()
  const unloadedIds = glyphIds.filter((id) => {
    const glyph = fontData?.glyphs[id]
    return glyph && !isGlyphGeometryLoaded(glyph)
  })
  if (projectId && unloadedIds.length > 0) {
    const loaded = await loadProjectGlyphGeometryClosure(projectId, unloadedIds)
    if (useStore.getState().projectId !== projectId) {
      return
    }
    hydrateGlyphGeometry(loaded, { geometryOnly: true })
  }
  useStore.getState().deleteGlyphs(glyphIds)
}
