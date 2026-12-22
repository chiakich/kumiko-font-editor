import { Box, Button, HStack, Text } from '@chakra-ui/react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { getFeatureName } from '@/features/common/openTypeFeatures/utils/featureName'
import { listGlyphFeatures } from '@/features/common/openTypeFeatures/utils/glyphRules'
import { useStore } from '@/store'

export function GlyphFeatureTags({ glyphId }: { glyphId: string }) {
  const { t } = useTranslation()
  const state = useStore((store) => store.fontData?.openTypeFeatures)
  const requestFeatureWorkspace = useStore(
    (store) => store.requestFeatureWorkspace
  )
  const tags = useMemo(
    () =>
      state
        ? [
            ...new Set(
              listGlyphFeatures(state, glyphId).map(
                ({ feature }) => feature.tag
              )
            ),
          ]
        : [],
    [glyphId, state]
  )
  if (tags.length === 0) {
    return null
  }
  return (
    <Box>
      <Text fontSize="xs" color="mutedForeground" mb={1}>
        {t('glyphInspector.usedInFeatures')}
      </Text>
      <HStack gap={1} wrap="wrap">
        {tags.map((tag) => (
          <Button
            key={tag}
            size="2xs"
            variant="outline"
            title={t('editor.openInFeatureWorkspace')}
            onClick={() => requestFeatureWorkspace({ kind: 'feature', tag })}
          >
            {getFeatureName(t, tag)}
          </Button>
        ))}
      </HStack>
    </Box>
  )
}
