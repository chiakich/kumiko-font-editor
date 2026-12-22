import { Button, Center, Heading, Text, VStack } from '@chakra-ui/react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useFlushCurrentDraft } from '@/hooks/useFlushCurrentDraft'

export function ScreenErrorMessage({ error }: { error: unknown }) {
  const { t } = useTranslation()
  const flushCurrentDraft = useFlushCurrentDraft({ allowErrorRetry: true })
  const [isReloading, setIsReloading] = useState(false)

  const reload = async () => {
    setIsReloading(true)
    try {
      await flushCurrentDraft()
    } catch (saveError) {
      // The browser still asks before it discards unsaved changes.
      console.warn('Saving before the reload failed.', saveError)
    }
    window.location.reload()
    setIsReloading(false)
  }

  return (
    <Center minH="100dvh" p={6}>
      <VStack role="alert" align="flex-start" gap={4} maxW="420px">
        <Heading size="lg">{t('screenError.title')}</Heading>
        <Text>{t('screenError.description')}</Text>
        <Button loading={isReloading} onClick={() => void reload()}>
          {t('screenError.reload')}
        </Button>
        <Text fontSize="xs" color="mutedForeground" wordBreak="break-word">
          {error instanceof Error ? error.message : String(error)}
        </Text>
      </VStack>
    </Center>
  )
}
