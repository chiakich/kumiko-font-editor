import { Button, HStack, Stack, Text } from '@chakra-ui/react'
import { useTranslation } from 'react-i18next'
import type { AutoFeatureSuggestion } from '@/lib/openTypeFeatures'
import { getFeatureName } from '@/features/common/openTypeFeatures/utils/featureName'

interface AutoFeatureSuggestionsProps {
  suggestions: AutoFeatureSuggestion[]
  onAccept: (suggestion: AutoFeatureSuggestion) => void
  onIgnore: (suggestion: AutoFeatureSuggestion) => void
  // Optional: suggestions derive live from the state, so most hosts need no
  // explicit rescan button.
  onScan?: () => void
}

export function AutoFeatureSuggestions({
  suggestions,
  onAccept,
  onIgnore,
  onScan,
}: AutoFeatureSuggestionsProps) {
  const { t } = useTranslation()

  return (
    <Stack gap={3}>
      <HStack justify="space-between">
        <Text fontSize="sm" fontWeight="900">
          {t('projectControl.autoFeatureSuggestions')}
        </Text>
        {onScan ? (
          <Button size="sm" onClick={onScan}>
            {t('projectControl.scan')}
          </Button>
        ) : null}
      </HStack>
      {suggestions.length === 0 ? (
        <Text fontSize="xs" color="mutedForeground">
          {t('projectControl.noPendingSuggestions')}
        </Text>
      ) : (
        suggestions.map((suggestion) => (
          <Stack
            key={suggestion.id}
            gap={2}
            borderWidth="1px"
            borderColor="controlBorder"
            borderRadius="sm"
            p={3}
          >
            <HStack gap={2}>
              <Text flex={1} minW={0} fontSize="sm" fontWeight="900">
                {getFeatureName(t, suggestion.featureTag)}
              </Text>
              <Text fontFamily="mono" fontSize="xs" color="mutedForeground">
                {suggestion.featureTag}
              </Text>
            </HStack>
            <Text fontSize="xs" color="mutedForeground">
              {t('projectControl.suggestionReason', {
                count: suggestion.ruleIds.length,
              })}
            </Text>
            <HStack gap={2}>
              <Button
                flex={1}
                size="xs"
                aria-label={`${t('projectControl.accept')} ${suggestion.featureTag}`}
                onClick={() => onAccept(suggestion)}
              >
                {t('projectControl.accept')}
              </Button>
              <Button
                flex={1}
                size="xs"
                variant="outline"
                aria-label={`${t('projectControl.ignore')} ${suggestion.featureTag}`}
                onClick={() => onIgnore(suggestion)}
              >
                {t('projectControl.ignore')}
              </Button>
            </HStack>
          </Stack>
        ))
      )}
    </Stack>
  )
}
