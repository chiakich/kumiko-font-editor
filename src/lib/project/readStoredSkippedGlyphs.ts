import {
  hasSkippedList,
  readSkippedGlyphs,
} from '@/lib/fontFormats/skippedGlyphs'
import {
  loadKumikoGlyphRecords,
  loadKumikoProjectRecord,
  makeKumikoGlyphKey,
  patchUnchangedKumikoProject,
} from '@/lib/project/kumikoProjectPersistence'
import type { KumikoProjectRecord } from '@/lib/project/kumikoProjectTypes'

// Older versions kept the list but took every glyph for exported.
export const readStoredSkippedGlyphs = async (
  project: KumikoProjectRecord
): Promise<KumikoProjectRecord> => {
  const ufo = project.sourceData?.ufo
  if (!ufo || ufo.areSkippedGlyphsRead || !hasSkippedList(ufo)) {
    return project
  }
  const names = readSkippedGlyphs(ufo)
  const { projectId } = project
  const glyphs = await loadKumikoGlyphRecords(
    names.map((name) => makeKumikoGlyphKey(projectId, name))
  )
  await patchUnchangedKumikoProject(
    project,
    {
      sourceData: {
        ...project.sourceData,
        ufo: { ...ufo, areSkippedGlyphsRead: true },
      },
    },
    glyphs.map((glyph) => ({ ...glyph, export: false })),
    []
  )
  return (await loadKumikoProjectRecord(projectId)) ?? project
}
