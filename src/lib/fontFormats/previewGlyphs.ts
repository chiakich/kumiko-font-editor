import { isGlyphGeometryLoaded, type GlyphData } from '@/domain'
import { kumikoGlyphRecordToGlyphData } from '@/lib/project/kumikoFontDataAdapter'
import {
  loadKumikoGlyphRecords,
  makeKumikoGlyphKey,
} from '@/lib/project/kumikoProjectPersistence'

const GLYPHS_PER_LOAD = 500

// The editor keeps outlines only for glyphs that were on screen, so the rest
// come from the saved project.
export const completePreviewGlyphs = async (
  projectId: string | null,
  glyphs: GlyphData[]
): Promise<GlyphData[]> => {
  if (!projectId) {
    return glyphs
  }
  const missingKeys = glyphs
    .filter((glyph) => !isGlyphGeometryLoaded(glyph))
    .map((glyph) => makeKumikoGlyphKey(projectId, glyph.id))

  const savedGlyphs = new Map<string, GlyphData>()
  for (let index = 0; index < missingKeys.length; index += GLYPHS_PER_LOAD) {
    const records = await loadKumikoGlyphRecords(
      missingKeys.slice(index, index + GLYPHS_PER_LOAD)
    )
    for (const record of records) {
      savedGlyphs.set(record.glyphId, kumikoGlyphRecordToGlyphData(record))
    }
  }

  return glyphs.map((glyph) => {
    const saved = savedGlyphs.get(glyph.id)
    return saved
      ? {
          ...glyph,
          activeLayerId: saved.activeLayerId,
          layerOrder: saved.layerOrder,
          layers: saved.layers,
        }
      : glyph
  })
}
