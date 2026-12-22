import { Button, Center, Heading, HStack, Text, VStack } from '@chakra-ui/react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { flushCurrentDraft } from '@/hooks/useFlushCurrentDraft'
import { useStore } from '@/store'

const SAVE_TIMEOUT_MS = 10_000

const withTimeout = (work: Promise<unknown>) =>
  Promise.race([
    work,
    new Promise((_, reject) =>
      setTimeout(
        () => reject(new Error('Saving took too long.')),
        SAVE_TIMEOUT_MS
      )
    ),
  ])

export function ScreenErrorMessage({ error }: { error: unknown }) {
  const { t } = useTranslation()
  const hasSaveConflict = useStore((state) => state.hasSaveConflict)
  const [status, setStatus] = useState<'idle' | 'saving' | 'failed'>('idle')

  const hasSaveFailed = status === 'failed'
  const saveAndReload = async () => {
    if (hasSaveConflict && !hasSaveFailed) {
      setStatus('failed')
      return
    }
    setStatus('saving')
    try {
      await withTimeout(
        flushCurrentDraft({
          allowErrorRetry: true,
          overwriteConflict: hasSaveFailed,
        })
      )
    } catch (saveError) {
      console.warn('Saving before the reload failed.', saveError)
      setStatus('failed')
      return
    }
    window.location.reload()
    setStatus('idle')
  }

  return (
    <Center minH="100dvh" p={6}>
      <VStack role="alert" align="flex-start" gap={4} maxW="420px">
        <Heading size="lg">
          {t(
            hasSaveFailed ? 'screenError.saveFailedTitle' : 'screenError.title'
          )}
        </Heading>
        <Text>
          {t(
            hasSaveFailed && hasSaveConflict
              ? 'projectUpdates.conflictDescription'
              : hasSaveFailed
                ? 'screenError.saveFailedDescription'
                : 'screenError.description'
          )}
        </Text>
        <HStack gap={3} flexWrap="wrap">
          <Button
            loading={status === 'saving'}
            onClick={() => void saveAndReload()}
          >
            {t(hasSaveFailed ? 'screenError.retry' : 'screenError.reload')}
          </Button>
          {hasSaveFailed ? (
            <Button variant="outline" onClick={() => window.location.reload()}>
              {t('screenError.discard')}
            </Button>
          ) : null}
        </HStack>
        <Text fontSize="xs" color="mutedForeground" wordBreak="break-word">
          {error instanceof Error ? error.message : String(error)}
        </Text>
      </VStack>
    </Center>
  )
}
