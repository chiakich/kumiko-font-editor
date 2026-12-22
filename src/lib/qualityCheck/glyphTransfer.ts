import type { ResolvedGlyph } from '@/lib/qualityCheck/resolvedGlyph'

export interface GlyphTransferChunk {
  glyphs: ResolvedGlyph[]
  removedIds: string[]
}

const GLYPHS_PER_CHUNK = 500

// Tracks what the worker already holds, so only changed glyphs are copied to it.
export const createGlyphTransfer = () => {
  const sent = new Map<string, ResolvedGlyph>()
  return {
    takeChanges: (
      glyphs: Record<string, ResolvedGlyph>
    ): GlyphTransferChunk[] => {
      const removedIds = [...sent.keys()].filter((id) => !glyphs[id])
      for (const id of removedIds) {
        sent.delete(id)
      }
      const changed = Object.values(glyphs).filter(
        (glyph) => sent.get(glyph.id) !== glyph
      )
      const chunks: GlyphTransferChunk[] =
        removedIds.length > 0 ? [{ glyphs: [], removedIds }] : []
      for (let index = 0; index < changed.length; index += GLYPHS_PER_CHUNK) {
        const chunk = changed.slice(index, index + GLYPHS_PER_CHUNK)
        chunks.push({ glyphs: chunk, removedIds: [] })
        for (const glyph of chunk) {
          sent.set(glyph.id, glyph)
        }
      }
      return chunks
    },
  }
}

export const applyGlyphTransfer = (
  held: Record<string, ResolvedGlyph>,
  { glyphs, removedIds }: GlyphTransferChunk
) => {
  for (const id of removedIds) {
    delete held[id]
  }
  for (const glyph of glyphs) {
    held[glyph.id] = glyph
  }
}
