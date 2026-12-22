import { useEffect, useRef } from 'react'
import { useFlushCurrentDraft } from '@/hooks/useFlushCurrentDraft'
import { prepareDraftSaveWorker } from '@/lib/project/draftSaveWorkerClient'
import {
  useStore,
  type PersistenceQueueState,
  type PersistenceStatus,
} from '@/store'

export const AUTO_DRAFT_SAVE_DELAY_MS = 10_000

const getErrorMessage = (error: unknown) =>
  error instanceof Error ? error.message : 'Auto draft save failed.'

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

export function useAutoDraftSave() {
  const fontData = useStore((state) => state.fontData)
  const projectId = useStore((state) => state.projectId)
  const projectTitle = useStore((state) => state.projectTitle)
  const persistenceQueue = useStore((state) => state.persistenceQueue)
  const isDirty = useStore((state) => state.isDirty)
  const persistenceStatus = useStore((state) => state.persistenceStatus)
  const setPersistenceStatus = useStore((state) => state.setPersistenceStatus)
  const flushCurrentDraft = useFlushCurrentDraft()
  const autosaveTimerRef = useRef<number | null>(null)

  useEffect(() => {
    if (projectId) {
      prepareDraftSaveWorker()
    }
  }, [projectId])

  useEffect(() => {
    if (
      !fontData ||
      !projectId ||
      !projectTitle ||
      !isDirty ||
      persistenceStatus === 'error'
    ) {
      if (autosaveTimerRef.current !== null) {
        window.clearTimeout(autosaveTimerRef.current)
        autosaveTimerRef.current = null
      }
      return
    }

    if (autosaveTimerRef.current !== null) {
      window.clearTimeout(autosaveTimerRef.current)
    }

    autosaveTimerRef.current = window.setTimeout(() => {
      void flushCurrentDraft().catch((error) => {
        setPersistenceStatus('error', getErrorMessage(error))
        console.warn('Auto draft save failed.', error)
      })
    }, AUTO_DRAFT_SAVE_DELAY_MS)

    return () => {
      if (autosaveTimerRef.current !== null) {
        window.clearTimeout(autosaveTimerRef.current)
        autosaveTimerRef.current = null
      }
    }
  }, [
    flushCurrentDraft,
    fontData,
    isDirty,
    persistenceStatus,
    persistenceQueue,
    projectId,
    projectTitle,
    setPersistenceStatus,
  ])

  useEffect(() => {
    if (!isDirty || persistenceStatus === 'saved') {
      return
    }

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    const handlePageHide = () => {
      void flushCurrentDraft().catch((error) => {
        console.warn('Pagehide draft save failed.', error)
      })
    }

    const shouldBlock = shouldBlockBeforeUnload({
      isDirty,
      persistenceQueue,
      persistenceStatus,
    })
    if (shouldBlock) {
      window.addEventListener('beforeunload', handleBeforeUnload)
    }
    window.addEventListener('pagehide', handlePageHide)
    return () => {
      if (shouldBlock) {
        window.removeEventListener('beforeunload', handleBeforeUnload)
      }
      window.removeEventListener('pagehide', handlePageHide)
    }
  }, [flushCurrentDraft, isDirty, persistenceQueue, persistenceStatus])
}
