import { toaster } from '@/components/ui/toaster'
import { flushCurrentDraft } from '@/hooks/useFlushCurrentDraft'
import i18n from '@/i18n'
import { describeDatabaseError } from '@/lib/project/databaseErrorText'
import { listenToDatabase } from '@/lib/project/persistence'

const BLOCKED_TOAST = 'database-blocked'
// Other tabs save first, which takes a moment.
const BLOCKED_NOTICE_DELAY_MS = 3000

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

export const watchDatabase = () => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const stop = listenToDatabase({
    onBlocked: () => {
      clearTimeout(timer)
      timer = setTimeout(
        () =>
          toaster.create({
            id: BLOCKED_TOAST,
            title: i18n.t('database.blockedTitle'),
            description: i18n.t('database.blockedDescription'),
            type: 'warning',
            duration: Infinity,
          }),
        BLOCKED_NOTICE_DELAY_MS
      )
    },
    onReady: () => {
      clearTimeout(timer)
      toaster.dismiss(BLOCKED_TOAST)
    },
    onOutdated: () => {
      flushCurrentDraft({ allowErrorRetry: true }).catch((error: unknown) =>
        console.warn('Saving before the upgrade failed.', error)
      )
      offerReload(
        i18n.t('database.outdatedTitle'),
        i18n.t('database.outdatedDescription')
      )
    },
  })
  return () => {
    clearTimeout(timer)
    stop()
  }
}
