import { withDraftSavesHeld } from '@/lib/project/flushPendingDraft'
import { publishProjectDraftSaved } from '@/lib/project/projectBroadcast'
import {
  listSyncDirtyKumikoGlyphIds,
  loadKumikoUiValue,
} from '@/lib/project/kumikoProjectPersistence'
import {
  loadProjectDraftMetadata,
  loadProjectGlyphGeometryClosure,
} from '@/lib/project/projectRepository'
import { createProjectUiStateSnapshot } from '@/lib/project/projectUiState'
import {
  sanitizeGlyphEditTimes,
  UFO_GLYPH_EDIT_TIMES_KEY,
} from '@/lib/glyph/glyphEditTimes'
import { hasBlockingDraftChanges } from '@/hooks/useAutoDraftSave'
import { useStore } from '@/store'

// Shows what a sync wrote to the database. Everything is read first, so the
// project on screen is checked right before it is replaced.
export const reloadProjectFromPersistence = async (
  projectId: string,
  options: { keepUnsavedChanges?: boolean } = {}
) => {
  const before = useStore.getState()
  const openGlyphIds = [
    ...new Set(
      [
        before.selectedGlyphId,
        ...before.editorGlyphIds,
        ...before.visibleBackdropLayerIds,
      ].filter((id): id is string => Boolean(id))
    ),
  ]
  const [project, unsentGlyphIds, glyphEditTimes, openGlyphs] =
    await Promise.all([
      loadProjectDraftMetadata(projectId),
      listSyncDirtyKumikoGlyphIds(projectId),
      loadKumikoUiValue(projectId, UFO_GLYPH_EDIT_TIMES_KEY),
      loadProjectGlyphGeometryClosure(projectId, openGlyphIds),
    ])
  const store = useStore.getState()
  if (!project || store.projectId !== projectId) {
    return true
  }
  if (
    options.keepUnsavedChanges &&
    hasBlockingDraftChanges(store.persistenceQueue)
  ) {
    return false
  }
  store.loadProjectState(
    project.id,
    project.title,
    project.fontData!,
    project.projectMetadata,
    project.projectSourceFormat ?? null,
    project.projectRoundTripFormat ?? null,
    createProjectUiStateSnapshot(store)
  )
  store.hydratePersistedLocalChanges(
    unsentGlyphIds,
    [],
    sanitizeGlyphEditTimes(glyphEditTimes)
  )
  store.hydrateGlyphGeometry(openGlyphs)
  // Undoing past this point would bring back the version just replaced.
  useStore.temporal.getState().clear()

  // Loading a project opens its overview; the user was in the middle of this.
  const glyphs = project.fontData!.glyphs
  if (
    store.workspaceView !== 'overview' &&
    store.editorGlyphIds.every((id) => glyphs[id])
  ) {
    useStore.setState({
      workspaceView: store.workspaceView,
      editorGlyphIds: store.editorGlyphIds,
      editorText: store.editorText,
      editorTextCursorIndex: store.editorTextCursorIndex,
      editorActiveGlyphIndex: store.editorActiveGlyphIndex,
      selectedNodeIds: [],
      selectedSegment: null,
    })
  }
  return true
}

// Keeps draft saves from putting the previous version back.
export const replaceOpenProject = <T>(
  projectId: string,
  replace: () => Promise<T>
) =>
  withDraftSavesHeld(projectId, () =>
    replace().finally(async () => {
      publishProjectDraftSaved({
        projectId,
        revision: null,
        projectChanged: true,
        uiStateChanged: false,
        glyphIds: [],
        deletedGlyphIds: [],
      })
      try {
        await reloadProjectFromPersistence(projectId)
      } catch (error) {
        // Left open, the old version would be saved over the new one.
        const store = useStore.getState()
        if (store.projectId === projectId) {
          store.closeProjectState()
        }
        throw error
      }
    })
  )
