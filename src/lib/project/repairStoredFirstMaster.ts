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
  KumikoGlyphLayerRecord,
  KumikoGlyphRecord,
  KumikoProjectRecord,
} from '@/lib/project/kumikoProjectTypes'
import {
  PROJECT_UI_STATE_KEY,
  type KumikoProjectUiState,
} from '@/lib/project/projectTypes'

const BACKUP_LAYER_ID = 'default-backup'

const hasOutlines = ({ paths, componentRefs }: KumikoGlyphLayerRecord) =>
  paths.length > 0 || componentRefs.length > 0

// Outlines drawn while the first master had no layer are in one of its own.
const moveOldLayer = (
  glyph: KumikoGlyphRecord,
  layerId: string
): KumikoGlyphRecord => {
  const { [OLD_FIRST_SOURCE_ID]: drawn, ...others } = glyph.layers
  if (!drawn) return glyph
  const layers = Object.fromEntries(
    Object.entries(others).map(([id, layer]) => [
      id,
      layer.associatedMasterId === OLD_FIRST_SOURCE_ID
        ? { ...layer, associatedMasterId: layerId }
        : layer,
    ])
  )
  const replaced = layers[layerId]
  const [first, backup] =
    replaced && hasOutlines(replaced) && !hasOutlines(drawn)
      ? [replaced, drawn]
      : [drawn, replaced]
  return {
    ...glyph,
    layers: {
      ...layers,
      [layerId]: {
        ...first,
        id: layerId,
        name: layerId,
        associatedMasterId: layerId,
      },
      ...(backup && {
        [BACKUP_LAYER_ID]: {
          ...backup,
          id: BACKUP_LAYER_ID,
          name: BACKUP_LAYER_ID,
          type: 'backup' as const,
          associatedMasterId: layerId,
        },
      }),
    },
    layerOrder: [
      ...new Set([
        ...glyph.layerOrder.map((id) =>
          id === OLD_FIRST_SOURCE_ID ? layerId : id
        ),
        ...(backup ? [BACKUP_LAYER_ID] : []),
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
  const first = repaired.sources![layerId]
  if (!project.sourceData?.ufo && project.sources?.[OLD_FIRST_SOURCE_ID]) {
    // The id its files were last written under.
    first.ufoId ??= OLD_FIRST_SOURCE_ID
  }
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
