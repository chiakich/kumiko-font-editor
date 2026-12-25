import i18n from '@/i18n'
import {
  OUTDATED_MESSAGE,
  UPGRADE_FAILED_MESSAGE,
} from '@/lib/project/persistence'

export const describeDatabaseError = (error: unknown) => {
  const message = error instanceof Error ? error.message : null
  if (message === OUTDATED_MESSAGE) {
    return i18n.t('database.outdatedDescription')
  }
  return message === UPGRADE_FAILED_MESSAGE
    ? i18n.t('database.upgradeFailedDescription')
    : null
}

// The errors of a browser are in English and for programmers.
export const describeSaveError = (error: unknown) => {
  const { name, message } = error instanceof Error ? error : new Error()
  if (message === OUTDATED_MESSAGE) {
    return i18n.t('database.outdatedUnsavedDescription')
  }
  return i18n.t(
    name === 'QuotaExceededError'
      ? 'projectControl.localSaveNoSpace'
      : 'projectControl.localSaveRefused'
  )
}
