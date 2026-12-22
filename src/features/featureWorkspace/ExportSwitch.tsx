import { HStack, Text } from '@chakra-ui/react'
import { useTranslation } from 'react-i18next'
import type { OpenTypeFeaturesState } from '@/lib/openTypeFeatures'
import { Switch } from '@/components/ui/switch'
import {
  isFeatureTagEnabled,
  setFeatureTagEnabled,
} from '@/features/common/openTypeFeatures/utils/featureEnablement'

interface ExportSwitchProps {
  state: OpenTypeFeaturesState
  tag: string
  onStateChange: (next: OpenTypeFeaturesState) => void
}

export function ExportSwitch({ state, tag, onStateChange }: ExportSwitchProps) {
  const { t } = useTranslation()
  const isExported = isFeatureTagEnabled(state, tag)
  return (
    <>
      <HStack justify="space-between" gap={3}>
        <Text fontSize="sm">{t('featureWorkspace.includeInFont')}</Text>
        <Switch
          size="sm"
          checked={isExported}
          aria-label={t('featureWorkspace.includeInFont')}
          onCheckedChange={(event) =>
            onStateChange(setFeatureTagEnabled(state, tag, event.checked))
          }
        />
      </HStack>
      {!isExported ? (
        <Text fontSize="xs" color="mutedForeground">
          {t('featureWorkspace.includeInFontOff')}
        </Text>
      ) : null}
    </>
  )
}
