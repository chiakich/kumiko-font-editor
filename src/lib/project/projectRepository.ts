import {
  deleteKumikoProjectRecord,
  loadKumikoGlyphRecord,
  loadKumikoGlyphRecords,
  listKumikoGlyphMetadataForProject,
  listKumikoProjectRecords,
  loadKumikoProjectRecord,
  loadKumikoUiValue,
  makeKumikoGlyphKey,
  replaceKumikoProjectDataInBatches,
  saveKumikoUiValue,
  renameKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import {
  fontDataToKumikoGlyphRecordBatches,
  fontDataToKumikoProjectRecord,
  kumikoGlyphRecordToGlyphData,
  kumikoGlyphRecordToGlyphMetadata,
  kumikoRecordsToFontData,
} from '@/lib/project/kumikoFontDataAdapter'
import { setSetInColumns } from '@/lib/preferences/writingDirection'
import { withDatabaseHeld } from '@/lib/project/persistence'
import { readStoredSkippedGlyphs } from '@/lib/project/readStoredSkippedGlyphs'
import { repairStoredFirstMaster } from '@/lib/project/repairStoredFirstMaster'
import {
  PROJECT_UI_STATE_KEY,
  toProjectSummary,
} from '@/lib/project/projectTypes'
import type {
  KumikoProjectDraft,
  KumikoProjectSummary,
} from '@/lib/project/projectTypes'

export const PROJECT_METADATA_UI_KEY = 'projectMetadata'
export const GLYPHS_PACKAGE_UI_KEY = 'glyphsPackage'
const PROJECT_DRAFT_GLYPH_BATCH_SIZE = 256

export type ProjectDraft = KumikoProjectDraft

const getRoundTripFormat = (
  sourceFormat: NonNullable<
    Awaited<ReturnType<typeof loadKumikoProjectRecord>>
  >['sourceFormat']
) => (sourceFormat === 'ufo' || sourceFormat === 'designspace' ? 'ufo' : null)

const projectRecordToDraft = async (
  record: NonNullable<Awaited<ReturnType<typeof loadKumikoProjectRecord>>>,
  options: { metadataOnly?: boolean } = {}
): Promise<ProjectDraft> => {
  const fontData = kumikoRecordsToFontData(record, [], options)
  if (options.metadataOnly) {
    const metadataRecords = await listKumikoGlyphMetadataForProject(
      record.projectId
    )
    const recordsByGlyphId = new Map(
      metadataRecords.map((glyphRecord) => [glyphRecord.glyphId, glyphRecord])
    )
    const orderedGlyphIds = new Set(record.glyphOrder)
    const orderedRecords = [
      ...record.glyphOrder
        .map((glyphId) => recordsByGlyphId.get(glyphId))
        .filter((glyphRecord): glyphRecord is NonNullable<typeof glyphRecord> =>
          Boolean(glyphRecord)
        ),
      ...metadataRecords.filter(
        (glyphRecord) => !orderedGlyphIds.has(glyphRecord.glyphId)
      ),
    ]
    for (const glyphRecord of orderedRecords) {
      fontData.glyphs[glyphRecord.glyphId] =
        kumikoGlyphRecordToGlyphMetadata(glyphRecord)
    }
  } else {
    const loadGlyphBatch = (
      records: Awaited<ReturnType<typeof loadKumikoGlyphRecords>>
    ) => {
      for (const glyphRecord of records) {
        fontData.glyphs[glyphRecord.glyphId] =
          kumikoGlyphRecordToGlyphData(glyphRecord)
      }
    }

    for (
      let index = 0;
      index < record.glyphOrder.length;
      index += PROJECT_DRAFT_GLYPH_BATCH_SIZE
    ) {
      const glyphIds = record.glyphOrder.slice(
        index,
        index + PROJECT_DRAFT_GLYPH_BATCH_SIZE
      )
      loadGlyphBatch(
        await loadKumikoGlyphRecords(
          glyphIds.map((glyphId) =>
            makeKumikoGlyphKey(record.projectId, glyphId)
          )
        )
      )
    }
  }

  return {
    id: record.projectId,
    title: record.title,
    lastModified: record.updatedAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    sourceName: record.sourceName ?? null,
    sourceType: record.sourceType ?? 'local',
    githubSource: record.githubSource ?? null,
    fontData,
    projectMetadata: await loadKumikoUiValue<Record<string, unknown>>(
      record.projectId,
      PROJECT_METADATA_UI_KEY
    ),
    projectSourceData: record.sourceData ?? null,
    projectSourceFormat: record.sourceFormat ?? null,
    projectRoundTripFormat: getRoundTripFormat(record.sourceFormat),
    projectGlyphsPackage: await loadKumikoUiValue(
      record.projectId,
      GLYPHS_PACKAGE_UI_KEY
    ),
    projectUiState: await loadKumikoUiValue(
      record.projectId,
      PROJECT_UI_STATE_KEY
    ),
  }
}

export const listProjectSummaries = async () => {
  const projects = await listKumikoProjectRecords()
  return projects
    .map((project) =>
      toProjectSummary({
        id: project.projectId,
        title: project.title,
        lastModified: project.updatedAt,
        createdAt: project.createdAt,
        updatedAt: project.updatedAt,
        sourceName: project.sourceName ?? null,
        sourceType: project.sourceType ?? 'local',
        githubSource: project.githubSource ?? null,
        projectSourceFormat: project.sourceFormat ?? null,
        projectRoundTripFormat: getRoundTripFormat(project.sourceFormat),
      })
    )
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

const bringUpToDate = async (
  record: NonNullable<Awaited<ReturnType<typeof loadKumikoProjectRecord>>>
) => readStoredSkippedGlyphs(await repairStoredFirstMaster(record))

export const loadProjectDraft = async (projectId: string) => {
  const record = await loadKumikoProjectRecord(projectId)
  return record ? projectRecordToDraft(await bringUpToDate(record)) : null
}

export const loadProjectDraftMetadata = async (projectId: string) => {
  const record = await loadKumikoProjectRecord(projectId)
  return record
    ? projectRecordToDraft(await bringUpToDate(record), {
        metadataOnly: true,
      })
    : null
}

export const saveProjectUiState = async (
  projectId: string,
  projectUiState: ProjectDraft['projectUiState']
) => {
  await saveKumikoUiValue(
    projectId,
    PROJECT_UI_STATE_KEY,
    projectUiState ?? null
  )
}

export const loadProjectGlyphGeometry = async (
  projectId: string,
  glyphId: string
) => {
  const record = await loadKumikoGlyphRecord(
    makeKumikoGlyphKey(projectId, glyphId)
  )
  return record ? kumikoGlyphRecordToGlyphData(record) : null
}

export const loadProjectGlyphGeometries = async (
  projectId: string,
  glyphIds: string[]
) =>
  (
    await loadKumikoGlyphRecords(
      glyphIds.map((glyphId) => makeKumikoGlyphKey(projectId, glyphId))
    )
  ).map(kumikoGlyphRecordToGlyphData)

export const loadProjectGlyphGeometryClosure = async (
  projectId: string,
  glyphIds: string[],
  options: { loadedGlyphIds?: Iterable<string> } = {}
) => {
  const loadedGlyphIds = new Set(options.loadedGlyphIds ?? [])
  const queuedGlyphIds = new Set<string>()
  const result: ReturnType<typeof kumikoGlyphRecordToGlyphData>[] = []
  let batchGlyphIds = [...new Set(glyphIds)].filter(
    (glyphId) => !loadedGlyphIds.has(glyphId)
  )

  while (batchGlyphIds.length > 0) {
    batchGlyphIds.forEach((glyphId) => queuedGlyphIds.add(glyphId))
    const records = await loadKumikoGlyphRecords(
      batchGlyphIds.map((glyphId) => makeKumikoGlyphKey(projectId, glyphId))
    )
    const nextBatchGlyphIds = new Set<string>()

    for (const record of records) {
      queuedGlyphIds.delete(record.glyphId)
      if (loadedGlyphIds.has(record.glyphId)) {
        continue
      }

      loadedGlyphIds.add(record.glyphId)
      result.push(kumikoGlyphRecordToGlyphData(record))
      for (const componentGlyphId of record.componentGlyphIds) {
        if (
          !loadedGlyphIds.has(componentGlyphId) &&
          !queuedGlyphIds.has(componentGlyphId)
        ) {
          nextBatchGlyphIds.add(componentGlyphId)
        }
      }
    }

    batchGlyphIds = [...nextBatchGlyphIds]
  }

  return result
}

export const loadProjectDraftSummary = async (projectId: string) => {
  const record = await loadKumikoProjectRecord(projectId)
  if (!record) {
    return null
  }
  return toProjectSummary({
    id: record.projectId,
    title: record.title,
    lastModified: record.updatedAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    sourceName: record.sourceName ?? null,
    sourceType: record.sourceType ?? 'local',
    githubSource: record.githubSource ?? null,
    projectSourceFormat: record.sourceFormat ?? null,
    projectRoundTripFormat: getRoundTripFormat(record.sourceFormat),
  })
}

const saveProjectDraftNow = async (draft: ProjectDraft) => {
  if (!draft.fontData) {
    throw new Error('Cannot save a Kumiko project without font data.')
  }

  const updatedAt = draft.updatedAt ?? draft.lastModified
  const project = fontDataToKumikoProjectRecord({
    projectId: draft.id,
    title: draft.title,
    fontData: draft.fontData,
    createdAt: draft.createdAt ?? updatedAt,
    updatedAt,
    sourceName: draft.sourceName ?? null,
    sourceType: draft.sourceType ?? 'local',
    sourceFormat: draft.projectSourceFormat ?? null,
    githubSource: draft.githubSource ?? null,
    sourceData: draft.projectSourceData ?? undefined,
    exportDirty: draft.projectExportDirty ?? false,
    syncDirty: draft.projectSyncDirty ?? false,
  })
  await replaceKumikoProjectDataInBatches(
    project,
    fontDataToKumikoGlyphRecordBatches({
      projectId: draft.id,
      fontData: draft.fontData,
      updatedAt,
      exportDirtyGlyphIds: draft.exportDirtyGlyphIds ?? [],
      syncDirtyGlyphIds: draft.syncDirtyGlyphIds ?? [],
      batchSize: PROJECT_DRAFT_GLYPH_BATCH_SIZE,
    })
  )
  await saveKumikoUiValue(
    draft.id,
    PROJECT_METADATA_UI_KEY,
    draft.projectMetadata ?? null
  )
  await saveKumikoUiValue(
    draft.id,
    GLYPHS_PACKAGE_UI_KEY,
    draft.projectGlyphsPackage ?? null
  )
  await saveKumikoUiValue(
    draft.id,
    PROJECT_UI_STATE_KEY,
    draft.projectUiState ?? null
  )
  return toProjectSummary(draft)
}

export const saveProjectDraft = (draft: ProjectDraft) =>
  withDatabaseHeld(() => saveProjectDraftNow(draft))

export const renameKumikoProject = async (projectId: string, title: string) => {
  await renameKumikoProjectRecord(projectId, title)
  return loadProjectDraftSummary(projectId)
}

export const deleteKumikoProject = async (projectId: string) => {
  await deleteKumikoProjectRecord(projectId)
  setSetInColumns(projectId, false)
}

export type { KumikoProjectDraft, KumikoProjectSummary }
