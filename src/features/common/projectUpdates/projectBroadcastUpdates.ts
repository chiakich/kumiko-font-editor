import { toaster } from '@/components/ui/toaster'
import { reloadAroundUnsavedGlyphs } from '@/features/common/glyphInspector/utils/reloadProject'
import { flushCurrentDraft } from '@/hooks/useFlushCurrentDraft'
import i18n from '@/i18n'
import { listSyncDirtyKumikoGlyphIds } from '@/lib/project/kumikoProjectPersistence'
import { runBetweenDraftSaves } from '@/lib/project/flushPendingDraft'
import type { ProjectDraftSavedMessage } from '@/lib/project/projectBroadcast'
import { getProjectBroadcastAction } from '@/lib/project/projectBroadcastPolicy'
import { loadProjectGlyphGeometryClosure } from '@/lib/project/projectRepository'
import { useStore } from '@/store'
import { forgetContourLocks } from '@/store/contourLocks'
import { forgetGlyphHistory } from '@/store/history'

const MAX_RELOAD_TRIES = 3

export const reportSaveConflict = () => {
  if (useStore.getState().hasSaveConflict) {
    return
  }
  const description = i18n.t('projectUpdates.conflictDescription')
  useStore.getState().setSaveConflict(description)
  toaster.create({
    title: i18n.t('projectUpdates.conflictTitle'),
    description,
    type: 'warning',
    duration: 12_000,
    closable: true,
  })
}

// Returns false when the message needs a full reload instead.
const mergeSavedGlyphs = (message: ProjectDraftSavedMessage) =>
  runBetweenDraftSaves(message.projectId, async () => {
    const { projectId } = message
    if (message.projectChanged && !useStore.getState().hasSaveConflict) {
      return false
    }
    const [glyphs, unsentGlyphIds] = await Promise.all([
      loadProjectGlyphGeometryClosure(projectId, message.glyphIds),
      listSyncDirtyKumikoGlyphIds(projectId),
    ])
    const store = useStore.getState()
    if (store.projectId !== projectId) {
      return true
    }
    // Something may have been edited here while the glyphs were read.
    if (getProjectBroadcastAction(store, message) === 'conflict') {
      reportSaveConflict()
    }

    const unsavedGlyphIds = new Set([
      ...store.dirtyGlyphIds,
      ...store.deletedGlyphIds,
    ])
    const isMergeable = (id: string) => !unsavedGlyphIds.has(id)
    const savedGlyphIds = new Set(message.glyphIds.filter(isMergeable))
    const deletedGlyphIds = message.deletedGlyphIds.filter(isMergeable)
    store.hydrateGlyphGeometry(glyphs.filter(({ id }) => savedGlyphIds.has(id)))
    store.hydrateGlyphGeometry(
      glyphs.filter(({ id }) => !savedGlyphIds.has(id)),
      { geometryOnly: true }
    )
    store.hydrateExternalGlyphDeletions(deletedGlyphIds)
    const replacedGlyphIds = [...savedGlyphIds, ...deletedGlyphIds]
    forgetGlyphHistory(useStore.temporal, replacedGlyphIds)
    forgetContourLocks(replacedGlyphIds)
    store.hydratePersistedLocalChanges(
      [...new Set([...store.localDirtyGlyphIds, ...unsentGlyphIds])],
      store.localDeletedGlyphIds,
      Object.fromEntries([...savedGlyphIds].map((id) => [id, Date.now()]))
    )
    return true
  })

export const applyProjectBroadcast = async (
  message: ProjectDraftSavedMessage
) => {
  const store = useStore.getState()
  const action = getProjectBroadcastAction(store, message)
  if (store.projectId !== message.projectId || action === 'ignore') {
    return
  }
  if (action === 'conflict') {
    reportSaveConflict()
  }
  if (message.projectChanged) {
    useStore.setState((state) => {
      state.projectEditTimes[message.projectId] = Date.now()
    })
  }
  // Settling a conflict loads the project again, so settings can wait.
  if (
    (action !== 'reload' || store.hasSaveConflict) &&
    (await mergeSavedGlyphs(message))
  ) {
    return
  }
  const isReloaded = await reloadAroundUnsavedGlyphs(
    message.projectId,
    (state) =>
      !state.hasSaveConflict &&
      getProjectBroadcastAction(state, message) !== 'conflict'
  )
  if (!isReloaded) {
    reportSaveConflict()
  }
}

// Keeps the unsaved changes of this window and takes the rest from the other.
export const retrySave = async () => {
  const { hasSaveConflict, projectId } = useStore.getState()
  if (!hasSaveConflict || !projectId) {
    await flushCurrentDraft({ allowErrorRetry: true })
    return
  }
  for (let attempt = 0; attempt < MAX_RELOAD_TRIES; attempt += 1) {
    await flushCurrentDraft({ allowErrorRetry: true, overwriteConflict: true })
    if (await reloadAroundUnsavedGlyphs(projectId, () => true)) {
      return
    }
  }
  throw new Error(i18n.t('projectUpdates.conflictDescription'))
}
