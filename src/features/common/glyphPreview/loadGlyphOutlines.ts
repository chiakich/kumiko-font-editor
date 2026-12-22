import type { GlyphData } from '@/domain'
import { loadProjectGlyphGeometryClosure } from '@/lib/project/projectRepository'

type Outlines = ReadonlyMap<string, GlyphData>

let batch: {
  projectId: string
  glyphIds: Set<string>
  outlines: Promise<Outlines>
} | null = null

// Tiles mount together, so their glyphs are read in one go. The result stays
// out of the project state: a change there compiles the preview font again.
export const loadGlyphOutlines = (
  projectId: string,
  glyphId: string
): Promise<Outlines> => {
  if (batch?.projectId === projectId) {
    batch.glyphIds.add(glyphId)
    return batch.outlines
  }
  const glyphIds = new Set([glyphId])
  const outlines = new Promise((resolve) => setTimeout(resolve)).then(
    async () => {
      if (batch?.glyphIds === glyphIds) {
        batch = null
      }
      const glyphs = await loadProjectGlyphGeometryClosure(projectId, [
        ...glyphIds,
      ])
      return new Map(glyphs.map((glyph) => [glyph.id, glyph]))
    }
  )
  batch = { projectId, glyphIds, outlines }
  return outlines
}
