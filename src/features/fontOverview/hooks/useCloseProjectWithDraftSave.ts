import { toaster } from '@/components/ui/toaster'
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { hasBlockingDraftChanges } from '@/hooks/useAutoDraftSave'
import { requireSavedDraft } from '@/hooks/useFlushCurrentDraft'
import { useStore } from '@/store'

export function useCloseProjectWithDraftSave() {
  const { t } = useTranslation()
  const closeProjectState = useStore((state) => state.closeProjectState)
  const persistenceStatus = useStore((state) => state.persistenceStatus)
  const persistenceError = useStore((state) => state.persistenceError)
  const isDirty = useStore((state) => state.isDirty)
  const projectId = useStore((state) => state.projectId)
  const projectTitle = useStore((state) => state.projectTitle)
  const fontData = useStore((state) => state.fontData)
  const [isClosingProject, setIsClosingProject] = useState(false)

  const closeProject = useCallback(async () => {
    if (isClosingProject) {
      return
    }

    if (!isDirty) {
      closeProjectState()
      return
    }

    if (!fontData || !projectId || !projectTitle) {
      closeProjectState()
      return
    }

    if (persistenceStatus === 'error') {
      toaster.create({
        title: t('fontOverview.closeProjectSaveFailed'),
        description:
          persistenceError ??
          t('fontOverview.closeProjectSaveFailedDescription'),
        type: 'warning',
        duration: 3200,
        closable: true,
      })
      return
    }

    setIsClosingProject(true)
    try {
      // Edits made during a save need another one.
      do {
        await requireSavedDraft()
      } while (
        useStore.getState().projectId === projectId &&
        hasBlockingDraftChanges(useStore.getState().persistenceQueue)
      )
      if (useStore.getState().projectId === projectId) closeProjectState()
    } catch (error) {
      console.warn('Save before closing project failed.', error)
      toaster.create({
        title: t('fontOverview.closeProjectSaveFailed'),
        description: t('fontOverview.closeProjectSaveFailedDescription'),
        type: 'error',
        duration: 3200,
        closable: true,
      })
    } finally {
      setIsClosingProject(false)
    }
  }, [
    closeProjectState,
    fontData,
    isClosingProject,
    isDirty,
    persistenceError,
    persistenceStatus,
    projectId,
    projectTitle,
    t,
  ])

  return { closeProject, isClosingProject }
}
