import {
  serializeGlyphsFileFromGlyphBatchesToBlob,
  type GlyphsBatchSerializeResult,
  type GlyphsFormatVersion,
} from '@/lib/fontFormats/glyphsExport'
import type { GlyphsSourceDocument } from '@/lib/fontFormats/glyphsMasters'
import {
  createGlyphsPackageDataFromGlyphBatches,
  type GlyphsPackageData,
  type GlyphsPackageBatchResult,
} from '@/lib/fontFormats/glyphsPackage'
import {
  kumikoGlyphRecordToGlyphData,
  kumikoRecordsToFontData,
} from '@/lib/project/kumikoFontDataAdapter'
import {
  listKumikoGlyphMetadataForProject,
  loadKumikoGlyphRecords,
  loadKumikoProjectRecord,
  loadKumikoUiValue,
  makeKumikoGlyphKey,
} from '@/lib/project/kumikoProjectPersistence'
import {
  GLYPHS_PACKAGE_UI_KEY,
  PROJECT_METADATA_UI_KEY,
} from '@/lib/project/projectRepository'
import type { KumikoProjectRecord } from '@/lib/project/kumikoProjectTypes'
import type { FontData, GlyphData } from '@/domain'
import {
  listIntermediateSources,
  toIntermediateLayers,
  withoutSources,
  type IntermediateSource,
} from '@/font/layerSources'

const GLYPHS_EXPORT_BATCH_SIZE = 128

const getOrderedGlyphIds = async (projectId: string, glyphOrder: string[]) => {
  const metadataRecords = await listKumikoGlyphMetadataForProject(projectId)
  const metadataByGlyphId = new Map(
    metadataRecords.map((record) => [record.glyphId, record])
  )
  const orderedGlyphIds = new Set(glyphOrder)
  return [
    ...glyphOrder.filter((glyphId) => metadataByGlyphId.has(glyphId)),
    ...metadataRecords
      .map((record) => record.glyphId)
      .filter((glyphId) => !orderedGlyphIds.has(glyphId)),
  ]
}

const createGlyphBatchLoader = (
  projectId: string,
  glyphIds: string[],
  batchSize = GLYPHS_EXPORT_BATCH_SIZE
): AsyncIterable<GlyphData[]> => ({
  async *[Symbol.asyncIterator]() {
    for (let index = 0; index < glyphIds.length; index += batchSize) {
      const batchGlyphIds = glyphIds.slice(index, index + batchSize)
      const records = await loadKumikoGlyphRecords(
        batchGlyphIds.map((glyphId) => makeKumikoGlyphKey(projectId, glyphId))
      )
      const recordsByGlyphId = new Map(
        records.map((record) => [record.glyphId, record])
      )
      yield batchGlyphIds
        .map((glyphId) => recordsByGlyphId.get(glyphId))
        .filter((record): record is NonNullable<typeof record> =>
          Boolean(record)
        )
        .map(kumikoGlyphRecordToGlyphData)
    }
  },
})

async function* loadExportGlyphs(
  batches: AsyncIterable<GlyphData[]>,
  intermediates: IntermediateSource[]
) {
  for await (const glyphs of batches) {
    yield glyphs.map((glyph) => toIntermediateLayers(glyph, intermediates))
  }
}

const readIntermediateSources = async (
  projectId: string,
  glyphIds: string[],
  fontData: FontData
): Promise<IntermediateSource[]> => {
  const candidates = listIntermediateSources(fontData)
  if (candidates.length === 0) return []
  const withAlternates = new Set<string | null | undefined>()
  for await (const glyphs of createGlyphBatchLoader(projectId, glyphIds)) {
    for (const { layers } of glyphs) {
      for (const layer of Object.values(layers ?? {})) {
        if (layer.type === 'bracket')
          withAlternates.add(layer.associatedMasterId)
      }
    }
  }
  // Glyphs files get alternates from masters only.
  return candidates.filter(({ source }) => !withAlternates.has(source.id))
}

export const getGlyphsSourceDocument = (
  project: KumikoProjectRecord
): GlyphsSourceDocument | undefined => {
  const { formatVersion, documentFields, isFullyRead, marks } =
    project.sourceData?.glyphs ?? {}
  return formatVersion && documentFields
    ? { formatVersion, fields: documentFields, isFullyRead, marks }
    : undefined
}

const loadCanonicalGlyphsExportState = async (
  projectId: string
): Promise<{
  baseFontData: FontData
  projectMetadata: Record<string, unknown> | null
  glyphIds: string[]
  intermediates: IntermediateSource[]
  source?: GlyphsSourceDocument
}> => {
  const project = await loadKumikoProjectRecord(projectId)
  if (!project) {
    throw new Error('找不到 Kumiko 專案')
  }

  const [projectMetadata, glyphIds] = await Promise.all([
    loadKumikoUiValue<Record<string, unknown>>(
      project.projectId,
      PROJECT_METADATA_UI_KEY
    ),
    getOrderedGlyphIds(project.projectId, project.glyphOrder),
  ])

  const fontData = kumikoRecordsToFontData(project, [], { metadataOnly: true })
  const intermediates = await readIntermediateSources(
    projectId,
    glyphIds,
    fontData
  )
  return {
    baseFontData: withoutSources(
      fontData,
      intermediates.map(({ source }) => source)
    ),
    intermediates,
    projectMetadata,
    glyphIds,
    source: getGlyphsSourceDocument(project),
  }
}

export const serializeCanonicalGlyphsProjectToBlob = async (input: {
  projectId: string
  formatVersion: GlyphsFormatVersion
  batchSize?: number
}): Promise<GlyphsBatchSerializeResult> => {
  const { baseFontData, projectMetadata, glyphIds, intermediates, source } =
    await loadCanonicalGlyphsExportState(input.projectId)

  return serializeGlyphsFileFromGlyphBatchesToBlob({
    baseFontData,
    projectMetadata,
    glyphBatches: loadExportGlyphs(
      createGlyphBatchLoader(input.projectId, glyphIds, input.batchSize),
      intermediates
    ),
    options: { formatVersion: input.formatVersion, source },
  })
}

export const createCanonicalGlyphsPackageData = async (input: {
  projectId: string
  batchSize?: number
}): Promise<GlyphsPackageBatchResult> => {
  const { baseFontData, projectMetadata, glyphIds, intermediates, source } =
    await loadCanonicalGlyphsExportState(input.projectId)
  const packageData = await loadKumikoUiValue<GlyphsPackageData>(
    input.projectId,
    GLYPHS_PACKAGE_UI_KEY
  )

  return createGlyphsPackageDataFromGlyphBatches({
    baseFontData,
    projectMetadata,
    glyphBatches: loadExportGlyphs(
      createGlyphBatchLoader(input.projectId, glyphIds, input.batchSize),
      intermediates
    ),
    packageData,
    source,
  })
}
