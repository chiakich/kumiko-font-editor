import {
  getProjectArchiveMetadata,
  getProjectArchiveSourceFormat,
} from '@/lib/project/projectArchive'
import { PROJECT_UI_STATE_KEY } from '@/lib/project/projectRepository'
import {
  fontDataToKumikoProjectRecord,
  glyphDataToKumikoGlyphRecord,
} from '@/lib/project/kumikoFontDataAdapter'
import {
  loadKumikoGlyphRecord,
  loadKumikoProjectRecord,
  loadKumikoUiValue,
  makeKumikoGlyphKey,
  patchKumikoProjectData,
} from '@/lib/project/kumikoProjectPersistence'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import type { FontData, GlyphData } from '@/domain'
import type { KumikoProjectUiState } from '@/lib/project/projectTypes'
import type { GlyphEditTimes } from '@/lib/glyph/glyphEditTimes'
import {
  UFO_GLYPH_EDIT_TIMES_KEY,
  withProjectGlyphEditTimes,
} from '@/lib/glyph/glyphEditTimes'

const withMissingGlyphs = (glyphOrder: string[], glyphIds: string[]) => {
  const known = new Set(glyphOrder)
  const missing = glyphIds.filter((id) => !known.has(id))
  return missing.length > 0 ? [...glyphOrder, ...missing] : glyphOrder
}

const toGlyphMetadataPatch = (glyph: GlyphData) => ({
  displayName: glyph.displayName ?? null,
  unicodes: glyph.unicodes ?? [],
  production: glyph.production,
  export: glyph.export,
  category: glyph.category,
  subCategory: glyph.subCategory,
  status: glyph.status,
  color: glyph.color,
  note: glyph.note,
  leftMetricsKey: glyph.leftMetricsKey,
  rightMetricsKey: glyph.rightMetricsKey,
  widthMetricsKey: glyph.widthMetricsKey,
  customData: glyph.customData,
  sourceData: glyph.sourceData,
})

export interface SaveDraftSnapshotInput {
  projectId: string
  projectTitle: string
  fontData: FontData
  dirtyGlyphIds: string[]
  deletedGlyphIds: string[]
  projectQueued?: boolean
  projectUiState?: KumikoProjectUiState | null
  glyphEditTimes: GlyphEditTimes
  selectedLayerId: string | null
}

export const saveDraftSnapshot = async (input: SaveDraftSnapshotInput) => {
  const persistedProject = await loadKumikoProjectRecord(input.projectId)
  const projectSourceFormat =
    getProjectArchiveSourceFormat() ?? persistedProject?.sourceFormat ?? null
  const projectMetadata =
    (await loadKumikoUiValue<Record<string, unknown>>(
      input.projectId,
      'projectMetadata'
    )) ?? getProjectArchiveMetadata()
  const now = Date.now()

  const projectChanged =
    !persistedProject ||
    Boolean(input.projectQueued) ||
    input.deletedGlyphIds.length > 0
  // Another tab may have stored newer settings, so only a tab that changed
  // some writes them.
  const project = projectChanged
    ? {
        ...fontDataToKumikoProjectRecord({
          projectId: input.projectId,
          title: input.projectTitle,
          fontData: input.fontData,
          createdAt: persistedProject?.createdAt ?? now,
          updatedAt: now,
          sourceName: persistedProject?.sourceName ?? null,
          sourceType: persistedProject?.sourceType ?? 'local',
          sourceFormat: projectSourceFormat,
          githubSource: persistedProject?.githubSource ?? null,
          sourceData: persistedProject?.sourceData,
          exportDirty: true,
          syncDirty: true,
        }),
        exportedDigest: persistedProject?.exportedDigest ?? null,
        syncedDigest: persistedProject?.syncedDigest ?? null,
      }
    : {
        ...persistedProject,
        updatedAt: now,
        glyphOrder: withMissingGlyphs(
          persistedProject.glyphOrder,
          input.dirtyGlyphIds.filter((id) => input.fontData.glyphs[id])
        ),
      }

  const dirtyGlyphs = [...new Set(input.dirtyGlyphIds)]
    .map((glyphId) => input.fontData.glyphs[glyphId])
    .filter((glyph): glyph is NonNullable<typeof glyph> => Boolean(glyph))
  const glyphsWithGeometry = dirtyGlyphs.filter(isGlyphGeometryLoaded)
  const metadataOnlyGlyphs = dirtyGlyphs.filter(
    (glyph) => !isGlyphGeometryLoaded(glyph)
  )

  const glyphsToSave = await Promise.all(
    glyphsWithGeometry.map(async (glyph) => {
      const existing = await loadKumikoGlyphRecord(
        makeKumikoGlyphKey(input.projectId, glyph.id)
      )
      const record = glyphDataToKumikoGlyphRecord({
        projectId: input.projectId,
        glyph,
        updatedAt: now,
        exportDirty: true,
        syncDirty: true,
      })
      return {
        ...record,
        exportedDigest: existing?.exportedDigest ?? null,
        syncedDigest: existing?.syncedDigest ?? null,
      }
    })
  )

  await patchKumikoProjectData({
    project,
    glyphsToSave,
    glyphKeysToDelete: [...new Set(input.deletedGlyphIds)].map((glyphId) =>
      makeKumikoGlyphKey(input.projectId, glyphId)
    ),
    glyphMetadataPatches: metadataOnlyGlyphs.map((glyph) => ({
      projectId: input.projectId,
      glyphId: glyph.id,
      patch: toGlyphMetadataPatch(glyph),
      updatedAt: now,
      exportDirty: true,
      syncDirty: true,
    })),
    uiStateToSave: [
      {
        projectId: input.projectId,
        key: UFO_GLYPH_EDIT_TIMES_KEY,
        value: input.glyphEditTimes,
      },
      {
        projectId: input.projectId,
        key: 'projectMetadata',
        value: withProjectGlyphEditTimes(projectMetadata, input.glyphEditTimes),
      },
      {
        projectId: input.projectId,
        key: PROJECT_UI_STATE_KEY,
        value: input.projectUiState ?? null,
      },
    ],
  })
}
