import {
  mayMissFirstMaster,
  OLD_FIRST_SOURCE_ID,
  repairFirstMaster,
} from '@/font/firstMaster'
import {
  listKumikoGlyphMetadataForProject,
  loadKumikoGlyphRecords,
  loadKumikoProjectRecord,
  loadKumikoUiValue,
  makeKumikoGlyphKey,
  patchUnchangedKumikoProject,
} from '@/lib/project/kumikoProjectPersistence'
import type {
  KumikoGlyphRecord,
  KumikoProjectRecord,
} from '@/lib/project/kumikoProjectTypes'
import {
  PROJECT_UI_STATE_KEY,
  type KumikoProjectUiState,
} from '@/lib/project/projectTypes'

const BACKUP_LAYER_ID = 'default-backup'

// Outlines drawn while the first master had no layer are in one of its own.
const moveOldLayer = (
  glyph: KumikoGlyphRecord,
  layerId: string
): KumikoGlyphRecord => {
  const { [OLD_FIRST_SOURCE_ID]: drawn, ...layers } = glyph.layers
  if (!drawn) return glyph
  const replaced = layers[layerId]
  const order = glyph.layerOrder.map((id) =>
    id === OLD_FIRST_SOURCE_ID ? layerId : id
  )
  const isBlank = drawn.paths.length === 0 && drawn.componentRefs.length === 0
  return {
    ...glyph,
    layers: {
      ...layers,
      [layerId]:
        replaced && isBlank
          ? replaced
          : {
              ...drawn,
              id: layerId,
              name: layerId,
              associatedMasterId: layerId,
            },
      ...(replaced && !isBlank
        ? {
            [BACKUP_LAYER_ID]: {
              ...replaced,
              id: BACKUP_LAYER_ID,
              name: BACKUP_LAYER_ID,
              type: 'backup' as const,
            },
          }
        : {}),
    },
    layerOrder: [
      ...new Set([
        ...order,
        ...(replaced && !isBlank ? [BACKUP_LAYER_ID] : []),
      ]),
    ],
    exportDirty: 1,
    syncDirty: 1,
  }
}

export const repairStoredFirstMaster = async (
  project: KumikoProjectRecord
): Promise<KumikoProjectRecord> => {
  if (!mayMissFirstMaster(project)) {
    return project
  }
  const { projectId } = project
  const metadata = await listKumikoGlyphMetadataForProject(projectId)
  const repaired = repairFirstMaster(project, metadata)
  if (!repaired) {
    return project
  }
  const layerId = Object.keys(repaired.sources!)[0]
  const glyphs = await loadKumikoGlyphRecords(
    metadata
      .filter(({ layerOrder }) => layerOrder.includes(OLD_FIRST_SOURCE_ID))
      .map(({ glyphId }) => makeKumikoGlyphKey(projectId, glyphId))
  )
  const uiState = await loadKumikoUiValue<KumikoProjectUiState>(
    projectId,
    PROJECT_UI_STATE_KEY
  )
  const rename = (id: string | null | undefined) =>
    id === OLD_FIRST_SOURCE_ID ? layerId : id
  await patchUnchangedKumikoProject(
    project,
    { ...repaired, exportDirty: 1, syncDirty: 1 },
    glyphs.map((glyph) => moveOldLayer(glyph, layerId)),
    uiState
      ? [
          {
            projectId,
            key: PROJECT_UI_STATE_KEY,
            value: {
              ...uiState,
              selectedLayerId: rename(uiState.selectedLayerId),
              activeMasterId: rename(uiState.activeMasterId),
            },
          },
        ]
      : []
  )
  return (await loadKumikoProjectRecord(projectId)) ?? project
}
