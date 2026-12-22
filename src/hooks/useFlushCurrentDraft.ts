import { useCallback } from 'react'
import { buildCurrentDraftFlushInput } from '@/store/currentDraftFlush'
import { flushPendingDraft } from '@/lib/project/flushPendingDraft'
import type { FontData } from '@/domain'
import { useStore, type PersistenceStatus } from '@/store'

interface FlushCurrentDraftOptions {
  allowErrorRetry?: boolean
  // Saves over the version another window stored.
  overwriteConflict?: boolean
}

interface CurrentDraftFlushState {
  projectId: string | null
  projectTitle: string
  fontData: FontData | null
  persistenceStatus: PersistenceStatus
}

interface FlushableCurrentDraftState extends CurrentDraftFlushState {
  projectId: string
  fontData: FontData
}

export const canFlushCurrentDraft = (
  state: CurrentDraftFlushState,
  options: FlushCurrentDraftOptions = {}
): state is FlushableCurrentDraftState =>
  Boolean(state.projectId) &&
  Boolean(state.projectTitle) &&
  Boolean(state.fontData) &&
  (state.persistenceStatus !== 'error' || options.allowErrorRetry === true)

export const flushCurrentDraft = async ({
  allowErrorRetry = false,
  overwriteConflict = false,
}: FlushCurrentDraftOptions = {}) => {
  const canSave = () =>
    overwriteConflict || !useStore.getState().hasSaveConflict
  const {
    projectId,
    projectTitle,
    fontData,
    persistenceStatus,
    persistenceQueue,
    dirtyGlyphIds,
    deletedGlyphIds,
    glyphEditTimes,
    selectedLayerId,
    selectedGlyphId,
    activeMasterId,
    editLocation,
    overviewSectionId,
    overviewTopGlyphId,
    overviewGridState,
    markDraftSaved,
    setPersistenceStatus,
  } = useStore.getState()

  const currentDraft = {
    projectId,
    projectTitle,
    fontData,
    persistenceStatus,
  }

  if (!canSave() || !canFlushCurrentDraft(currentDraft, { allowErrorRetry })) {
    return false
  }

  return flushPendingDraft({
    canSave,
    ...buildCurrentDraftFlushInput({
      activeMasterId,
      deletedGlyphIds,
      dirtyGlyphIds,
      editLocation,
      fontData: currentDraft.fontData,
      glyphEditTimes,
      markDraftSaved,
      overviewGridState,
      overviewSectionId,
      overviewTopGlyphId,
      persistenceQueue,
      projectId: currentDraft.projectId,
      projectTitle: currentDraft.projectTitle,
      selectedGlyphId,
      selectedLayerId,
      setPersistenceStatus,
    }),
  })
}

// For steps that read the saved project next and must not miss an edit.
export const requireSavedDraft = async () => {
  await flushCurrentDraft({ allowErrorRetry: true })
  const { hasSaveConflict, persistenceError } = useStore.getState()
  if (hasSaveConflict) {
    throw new Error(persistenceError ?? 'Unable to save project draft.')
  }
}

export const useFlushCurrentDraft = ({
  allowErrorRetry = false,
}: FlushCurrentDraftOptions = {}) =>
  useCallback(() => flushCurrentDraft({ allowErrorRetry }), [allowErrorRetry])
