import {
  runBetweenDraftSaves,
  withDraftSavesHeld,
} from '@/lib/project/flushPendingDraft'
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
import { useStore } from '@/store'

type StoreState = ReturnType<typeof useStore.getState>

const readSavedProject = async (projectId: string) => {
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
  return { project, unsentGlyphIds, glyphEditTimes, openGlyphs }
}

const showSavedProject = (
  {
    project,
    unsentGlyphIds,
    glyphEditTimes,
    openGlyphs,
  }: Awaited<ReturnType<typeof readSavedProject>>,
  { keepUnsavedGlyphs = false } = {}
) => {
  if (!project) {
    return
  }
  const store = useStore.getState()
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
    keepUnsavedGlyphs ? store.localDeletedGlyphIds : [],
    sanitizeGlyphEditTimes(glyphEditTimes)
  )
  store.hydrateGlyphGeometry(openGlyphs)
  if (keepUnsavedGlyphs) {
    store.restoreUnsavedGlyphs(store)
  }

  // Loading a project opens its overview; the user was in the middle of this.
  const { glyphs } = useStore.getState().fontData!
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
}

// Shows what a sync wrote to the database.
export const reloadProjectFromPersistence = async (projectId: string) => {
  const saved = await readSavedProject(projectId)
  if (useStore.getState().projectId === projectId) {
    showSavedProject(saved)
  }
}

// Shows what another window saved. Returns false when unsaved changes here do
// not fit with it; they are checked right before the project is replaced.
export const reloadAroundUnsavedGlyphs = (
  projectId: string,
  fitsUnsavedChanges: (state: StoreState) => boolean
) =>
  runBetweenDraftSaves(projectId, async () => {
    const saved = await readSavedProject(projectId)
    const state = useStore.getState()
    if (state.projectId !== projectId) {
      return true
    }
    if (state.persistenceQueue.projectQueued || !fitsUnsavedChanges(state)) {
      return false
    }
    showSavedProject(saved, { keepUnsavedGlyphs: true })
    return true
  })

// Keeps draft saves from putting the previous version back.
export const replaceOpenProject = <T>(
  projectId: string,
  replace: () => Promise<T>
) =>
  withDraftSavesHeld(projectId, () => {
    // Can start after this was asked for; the reload would drop those changes.
    const { hasSaveConflict, persistenceError } = useStore.getState()
    if (hasSaveConflict) {
      return Promise.reject(
        new Error(persistenceError ?? 'Unable to save project draft.')
      )
    }
    return replace().finally(async () => {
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
  })
