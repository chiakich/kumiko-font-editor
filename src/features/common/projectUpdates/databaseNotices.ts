import { toaster } from '@/components/ui/toaster'
import { hasBlockingDraftChanges } from '@/hooks/startAutoDraftSave'
import { flushCurrentDraft } from '@/hooks/useFlushCurrentDraft'
import i18n from '@/i18n'
import { describeDatabaseError } from '@/lib/project/databaseErrorText'
import { releaseDraftSaveWorker } from '@/lib/project/draftSaveWorkerClient'
import { listenToDatabase } from '@/lib/project/persistence'
import { useStore } from '@/store'

const BLOCKED_TOAST = 'database-blocked'

const offerReload = (title: string, description: string) =>
  toaster.create({
    id: 'database-unusable',
    title,
    description,
    type: 'warning',
    duration: Infinity,
    closable: true,
    action: {
      label: i18n.t('database.reload'),
      onClick: () => window.location.reload(),
    },
  })

// Without this an unreadable database looks like one without projects.
export const reportDatabaseError = (error: unknown) => {
  const description = describeDatabaseError(error)
  if (description) offerReload(i18n.t('database.unreadableTitle'), description)
}

const saveBeforeLeaving = async () => {
  await flushCurrentDraft({ allowErrorRetry: true }).catch((error: unknown) =>
    console.warn('Saving before the upgrade failed.', error)
  )
  releaseDraftSaveWorker()
  const isUnsaved = hasBlockingDraftChanges(
    useStore.getState().persistenceQueue
  )
  offerReload(
    i18n.t('database.outdatedTitle'),
    i18n.t(
      isUnsaved
        ? 'database.outdatedUnsavedDescription'
        : 'database.outdatedDescription'
    )
  )
}

export const watchDatabase = () =>
  listenToDatabase({
    onBlocked: () =>
      toaster.create({
        id: BLOCKED_TOAST,
        title: i18n.t('database.blockedTitle'),
        description: i18n.t('database.blockedDescription'),
        type: 'warning',
        duration: Infinity,
      }),
    onReady: () => toaster.dismiss(BLOCKED_TOAST),
    onOutdated: saveBeforeLeaving,
  })
