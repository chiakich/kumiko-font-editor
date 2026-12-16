import {
  listSyncDirtyKumikoGlyphIds,
  loadKumikoUiValue,
} from '@/lib/project/kumikoProjectPersistence'
import { loadProjectDraftMetadata } from '@/lib/project/projectRepository'
import {
  sanitizeGlyphEditTimes,
  UFO_GLYPH_EDIT_TIMES_KEY,
} from '@/lib/glyph/glyphEditTimes'
import { useStore } from '@/store'

// Shows what a sync wrote to the database. Everything is read first, so the
// project on screen is checked right before it is replaced.
export const reloadProjectFromPersistence = async (projectId: string) => {
  const [project, unsentGlyphIds, glyphEditTimes] = await Promise.all([
    loadProjectDraftMetadata(projectId),
    listSyncDirtyKumikoGlyphIds(projectId),
    loadKumikoUiValue(projectId, UFO_GLYPH_EDIT_TIMES_KEY),
  ])
  const store = useStore.getState()
  if (!project || store.projectId !== projectId) {
    return
  }
  store.loadProjectState(
    project.id,
    project.title,
    project.fontData!,
    project.projectMetadata,
    project.projectSourceFormat ?? null,
    project.projectRoundTripFormat ?? null,
    project.projectUiState
  )
  store.hydratePersistedLocalChanges(
    unsentGlyphIds,
    [],
    sanitizeGlyphEditTimes(glyphEditTimes)
  )
}
