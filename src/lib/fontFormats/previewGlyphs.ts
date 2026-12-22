import { isGlyphGeometryLoaded, type GlyphData } from '@/domain'
import { getActiveLayerId } from '@/domain/glyphLayer'
import { withFirstMasterLayer } from '@/font/designspaceLocation'
import { kumikoGlyphRecordToGlyphData } from '@/lib/project/kumikoFontDataAdapter'
import {
  loadKumikoGlyphRecords,
  makeKumikoGlyphKey,
} from '@/lib/project/kumikoProjectPersistence'
import type { KumikoGlyphRecord } from '@/lib/project/kumikoProjectTypes'

const GLYPHS_PER_LOAD = 2000

// Other masters and backups of a large font would fill the memory for nothing.
const withPreviewLayerOnly = (
  record: KumikoGlyphRecord,
  masterIds: Array<string | null>
) => {
  const glyph = withFirstMasterLayer(
    kumikoGlyphRecordToGlyphData(record),
    masterIds
  )
  const layerId = getActiveLayerId(glyph)
  const layer = glyph.layers?.[layerId]
  return {
    activeLayerId: layerId,
    layerOrder: [layerId],
    layers: layer ? { [layerId]: layer } : {},
  }
}

// The editor keeps outlines only for glyphs that were on screen, so the rest
// come from the saved project.
export const completePreviewGlyphs = async (
  projectId: string | null,
  glyphs: GlyphData[],
  masterIds: Array<string | null>
): Promise<GlyphData[]> => {
  if (!projectId) {
    return glyphs.map((glyph) => withFirstMasterLayer(glyph, masterIds))
  }
  const missingKeys = glyphs
    .filter((glyph) => !isGlyphGeometryLoaded(glyph))
    .map((glyph) => makeKumikoGlyphKey(projectId, glyph.id))

  const savedGlyphs = new Map<string, ReturnType<typeof withPreviewLayerOnly>>()
  for (let index = 0; index < missingKeys.length; index += GLYPHS_PER_LOAD) {
    const records = await loadKumikoGlyphRecords(
      missingKeys.slice(index, index + GLYPHS_PER_LOAD)
    )
    for (const record of records) {
      savedGlyphs.set(record.glyphId, withPreviewLayerOnly(record, masterIds))
    }
  }

  return glyphs.map((glyph) => {
    const saved = savedGlyphs.get(glyph.id)
    return saved
      ? { ...glyph, ...saved }
      : withFirstMasterLayer(glyph, masterIds)
  })
}
