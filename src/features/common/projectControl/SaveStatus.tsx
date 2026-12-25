import { Button, Spinner, Text } from '@chakra-ui/react'
import { Check, WarningTriangle } from 'iconoir-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toaster } from '@/components/ui/toaster'
import { Tooltip } from '@/components/ui/tooltip'
import { retrySave } from '@/features/common/projectUpdates/projectBroadcastUpdates'
import { hasBlockingDraftChanges } from '@/hooks/startAutoDraftSave'
import { useFlushCurrentDraft } from '@/hooks/useFlushCurrentDraft'
import { useStore } from '@/store'

const STATUS = {
  h: 8,
  px: 2.5,
  gap: 1,
  fontSize: 'xs',
  fontWeight: 600,
  whiteSpace: 'nowrap',
  flexShrink: 0,
} as const

export function SaveStatus() {
  const { t } = useTranslation()
  const status = useStore((state) => state.persistenceStatus)
  const error = useStore((state) => state.persistenceError)
  // Which glyph is open is stored too, but nobody waits for that.
  const hasUnsavedWork = useStore((state) =>
    hasBlockingDraftChanges(state.persistenceQueue)
  )
  const saveNow = useFlushCurrentDraft()
  const [isBusy, setIsBusy] = useState(false)
  const message = error ?? t('projectControl.localSaveFailedFallback')

  const run = async (
    save: () => Promise<unknown>,
    titles: { done?: string; failed: string }
  ) => {
    setIsBusy(true)
    try {
      await save()
      if (titles.done) {
        toaster.create({
          title: titles.done,
          type: 'success',
          duration: 1800,
          closable: true,
        })
      }
    } catch (reason) {
      toaster.create({
        title: titles.failed,
        description: reason instanceof Error ? reason.message : message,
        type: 'error',
        duration: 3600,
        closable: true,
      })
    } finally {
      setIsBusy(false)
    }
  }

  if (status === 'error') {
    return (
      <Tooltip
        content={t('projectControl.localSaveFailedRetryTooltip', {
          message: message.replace(/[。.]$/, ''),
        })}
      >
        <Button
          {...STATUS}
          size="sm"
          variant="ghost"
          color="dangerText"
          loading={isBusy}
          onClick={() =>
            void run(retrySave, {
              done: t('projectControl.localSaveRetrySucceeded'),
              failed: t('projectControl.localSaveRetryFailed'),
            })
          }
        >
          <WarningTriangle width={14} height={14} aria-hidden="true" />
          {t('projectBar.saveFailed')}
        </Button>
      </Tooltip>
    )
  }
  if (status === 'queued' && hasUnsavedWork && !isBusy) {
    // Saving by itself takes up to half a minute.
    return (
      <Tooltip content={t('projectControl.localSaveNow')}>
        <Button
          {...STATUS}
          size="sm"
          variant="ghost"
          color="mutedForeground"
          onClick={() =>
            void run(saveNow, {
              failed: t('projectControl.localSaveFailedFallback'),
            })
          }
        >
          {t('projectBar.queued')}
        </Button>
      </Tooltip>
    )
  }
  const isSaving = (status === 'saving' && hasUnsavedWork) || isBusy
  return (
    <Text
      {...STATUS}
      display="inline-flex"
      alignItems="center"
      color={isSaving ? 'mutedForeground' : 'successText'}
      role="status"
    >
      {isSaving ? (
        <Spinner size="xs" borderWidth="1.5px" />
      ) : (
        <Check width={14} height={14} strokeWidth={2.2} aria-hidden="true" />
      )}
      {t(isSaving ? 'projectBar.saving' : 'projectBar.saved')}
    </Text>
  )
}
