import { flushCurrentDraft } from '@/hooks/useFlushCurrentDraft'
import {
  useStore,
  type GlobalState,
  type PersistenceQueueState,
  type PersistenceStatus,
} from '@/store'

export const AUTO_DRAFT_SAVE_DELAY_MS = 10_000
// Counted from the first change that is not stored, however busy it stays.
export const AUTO_DRAFT_SAVE_MAX_WAIT_MS = 20_000
// A pointer or key that never seems to come up must not hold a save for ever.
export const AUTO_DRAFT_SAVE_MAX_HOLD_MS = 10_000
export const AUTO_DRAFT_SAVE_AFTER_GESTURE_MS = 200

export const hasBlockingDraftChanges = (queue: PersistenceQueueState) =>
  queue.projectQueued ||
  queue.glyphIds.length > 0 ||
  queue.deletedGlyphIds.length > 0

export const shouldBlockBeforeUnload = ({
  isDirty,
  persistenceQueue,
  persistenceStatus,
}: {
  isDirty: boolean
  persistenceQueue: PersistenceQueueState
  persistenceStatus: PersistenceStatus
}) =>
  isDirty &&
  persistenceStatus !== 'saved' &&
  hasBlockingDraftChanges(persistenceQueue)

const getErrorMessage = (error: unknown) =>
  error instanceof Error ? error.message : 'Auto draft save failed.'

const canAutoSave = (state: GlobalState) =>
  Boolean(state.fontData && state.projectId && state.projectTitle) &&
  state.isDirty &&
  state.persistenceStatus !== 'error'

const findLastEditRevision = (queue: PersistenceQueueState) => {
  let last = queue.projectRevision ?? 0
  for (const id in queue.glyphRevisions) {
    last = Math.max(last, queue.glyphRevisions[id])
  }
  for (const id in queue.deletedGlyphRevisions) {
    last = Math.max(last, queue.deletedGlyphRevisions[id])
  }
  return last
}

// Returns a function that stops it.
export const startAutoDraftSave = () => {
  let timer: number | null = null
  let firstChangeAt: number | null = null
  let lastEditAt = 0
  let seenRevision = 0
  let savingRevision: number | null = null
  let runningSaves = 0
  let projectId: string | null = null
  const heldPointers = new Set<number>()

  const cancel = () => {
    if (timer !== null) window.clearTimeout(timer)
    timer = null
  }

  const schedule = () => {
    cancel()
    if (firstChangeAt === null) return
    const now = Date.now()
    const dueAt = Math.min(
      lastEditAt + AUTO_DRAFT_SAVE_DELAY_MS,
      firstChangeAt + AUTO_DRAFT_SAVE_MAX_WAIT_MS
    )
    const latestAt = dueAt + AUTO_DRAFT_SAVE_MAX_HOLD_MS
    const saveAt =
      heldPointers.size > 0
        ? latestAt
        : Math.min(
            Math.max(dueAt, now + AUTO_DRAFT_SAVE_AFTER_GESTURE_MS),
            latestAt
          )
    timer = window.setTimeout(
      () => {
        timer = null
        heldPointers.clear()
        // The end of the running save looks again.
        if (runningSaves === 0) void save()
      },
      Math.max(0, saveAt - now)
    )
  }

  const follow = (state: GlobalState) => {
    if (state.projectId !== projectId) {
      projectId = state.projectId
      firstChangeAt = null
      seenRevision = 0
      savingRevision = null
    }
    const { persistenceQueue } = state
    if (!canAutoSave(state)) {
      cancel()
      firstChangeAt = null
      seenRevision = persistenceQueue.revision
      if (!state.isDirty) savingRevision = null
      return
    }
    const isEdited = findLastEditRevision(persistenceQueue) > seenRevision
    seenRevision = persistenceQueue.revision
    if (firstChangeAt === null) {
      if (persistenceQueue.revision === savingRevision) return
      firstChangeAt = Date.now()
    } else if (!isEdited) {
      return
    }
    lastEditAt = Date.now()
    schedule()
  }

  const save = async ({ allowErrorRetry = false } = {}) => {
    const { isDirty, persistenceQueue } = useStore.getState()
    if (!isDirty || persistenceQueue.revision === savingRevision) return
    cancel()
    firstChangeAt = null
    savingRevision = persistenceQueue.revision
    runningSaves += 1
    try {
      await flushCurrentDraft({ allowErrorRetry })
    } catch (error) {
      useStore.getState().setPersistenceStatus('error', getErrorMessage(error))
      console.warn('Auto draft save failed.', error)
    } finally {
      runningSaves -= 1
      if (runningSaves === 0) {
        savingRevision = null
        follow(useStore.getState())
        schedule()
      }
    }
  }

  const holdPointer = (event: PointerEvent) => {
    heldPointers.add(event.pointerId)
    schedule()
  }
  const releasePointer = (event: PointerEvent) => {
    if (heldPointers.delete(event.pointerId)) schedule()
  }
  // A failed save gets one more try, as the page may not come back.
  const saveBeforeLeaving = () => void save({ allowErrorRetry: true })
  const handleVisibility = () => {
    if (document.visibilityState !== 'hidden') return
    heldPointers.clear()
    saveBeforeLeaving()
  }
  const handleBeforeUnload = (event: BeforeUnloadEvent) => {
    if (!shouldBlockBeforeUnload(useStore.getState())) return
    event.preventDefault()
    event.returnValue = ''
    // Goes on while the browser asks.
    saveBeforeLeaving()
  }

  const unsubscribe = useStore.subscribe((state, previous) => {
    if (
      state.persistenceQueue !== previous.persistenceQueue ||
      state.projectId !== previous.projectId ||
      state.isDirty !== previous.isDirty ||
      state.persistenceStatus !== previous.persistenceStatus
    ) {
      follow(state)
    }
  })
  const capture = { capture: true }
  window.addEventListener('pointerdown', holdPointer, capture)
  window.addEventListener('pointerup', releasePointer, capture)
  window.addEventListener('pointercancel', releasePointer, capture)
  window.addEventListener('pagehide', saveBeforeLeaving)
  window.addEventListener('beforeunload', handleBeforeUnload)
  document.addEventListener('visibilitychange', handleVisibility)
  follow(useStore.getState())

  return () => {
    cancel()
    unsubscribe()
    window.removeEventListener('pointerdown', holdPointer, capture)
    window.removeEventListener('pointerup', releasePointer, capture)
    window.removeEventListener('pointercancel', releasePointer, capture)
    window.removeEventListener('pagehide', saveBeforeLeaving)
    window.removeEventListener('beforeunload', handleBeforeUnload)
    document.removeEventListener('visibilitychange', handleVisibility)
  }
}
