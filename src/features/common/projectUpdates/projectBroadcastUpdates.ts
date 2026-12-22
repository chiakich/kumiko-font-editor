import { toaster } from '@/components/ui/toaster'
import { reloadProjectFromPersistence } from '@/features/common/glyphInspector/utils/reloadProject'
import { flushCurrentDraft } from '@/hooks/useFlushCurrentDraft'
import i18n from '@/i18n'
import { listSyncDirtyKumikoGlyphIds } from '@/lib/project/kumikoProjectPersistence'
import type { ProjectDraftSavedMessage } from '@/lib/project/projectBroadcast'
import { getProjectBroadcastAction } from '@/lib/project/projectBroadcastPolicy'
import { loadProjectGlyphGeometryClosure } from '@/lib/project/projectRepository'
import { useStore } from '@/store'
import { forgetGlyphHistory } from '@/store/history'

const MAX_RELOAD_TRIES = 3

const reportConflict = () => {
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

const mergeSavedGlyphs = async (message: ProjectDraftSavedMessage) => {
  const { projectId } = message
  const [glyphs, unsentGlyphIds] = await Promise.all([
    loadProjectGlyphGeometryClosure(projectId, message.glyphIds),
    listSyncDirtyKumikoGlyphIds(projectId),
  ])
  const store = useStore.getState()
  if (store.projectId !== projectId) {
    return
  }
  // Something may have been edited here while the glyphs were read.
  if (getProjectBroadcastAction(store, message) === 'conflict') {
    reportConflict()
    return
  }

  const savedGlyphIds = new Set(message.glyphIds)
  store.hydrateGlyphGeometry(glyphs.filter(({ id }) => savedGlyphIds.has(id)))
  store.hydrateGlyphGeometry(
    glyphs.filter(({ id }) => !savedGlyphIds.has(id)),
    { geometryOnly: true }
  )
  store.hydrateExternalGlyphDeletions(message.deletedGlyphIds)
  forgetGlyphHistory(useStore.temporal, [
    ...message.glyphIds,
    ...message.deletedGlyphIds,
  ])
  store.hydratePersistedLocalChanges(
    [...new Set([...store.localDirtyGlyphIds, ...unsentGlyphIds])],
    store.localDeletedGlyphIds
  )
}

const reloadSavedProject = async (message: ProjectDraftSavedMessage) => {
  for (let attempt = 0; attempt < MAX_RELOAD_TRIES; attempt += 1) {
    const store = useStore.getState()
    if (store.projectId !== message.projectId) {
      return
    }
    if (getProjectBroadcastAction(store, message) === 'conflict') {
      break
    }
    // Only glyphs are waiting here, so saving them keeps the other tab's work.
    await flushCurrentDraft()
    const isReloaded = await reloadProjectFromPersistence(message.projectId, {
      keepUnsavedChanges: true,
    })
    if (isReloaded) {
      return
    }
  }
  reportConflict()
}

export const applyProjectBroadcast = async (
  message: ProjectDraftSavedMessage
) => {
  const store = useStore.getState()
  if (store.projectId !== message.projectId) {
    return
  }
  const action = getProjectBroadcastAction(store, message)
  if (action === 'conflict') {
    reportConflict()
  } else if (action === 'merge') {
    await mergeSavedGlyphs(message)
  } else if (action === 'reload') {
    await reloadSavedProject(message)
  }
}
