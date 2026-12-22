import { Box, Input, Spinner, Stack, Text } from '@chakra-ui/react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FontData } from '@/domain'
import {
  isVerticalFeature,
  type OpenTypeFeaturesState,
} from '@/lib/openTypeFeatures'
import { ShapedRunSvg } from '@/features/common/openTypeFeatures/components/ShapedRunSvg'
import {
  useShapingPreview,
  type ShapingPreviewRun,
} from '@/features/common/openTypeFeatures/hooks/useShapingPreview'
import { getFeatureName } from '@/features/common/openTypeFeatures/utils/featureName'
import { buildFeatureSample } from '@/features/common/openTypeFeatures/utils/featureSpecimen'
import { hasSameShape } from '@/features/common/openTypeFeatures/utils/shapedRun'
import { findShapingLanguage } from '@/features/common/openTypeFeatures/utils/shapingLanguage'

interface FeatureComparisonProps {
  fontData: FontData
  isExported: boolean
  state: OpenTypeFeaturesState
  tag: string
}

const RUN_SIZE = 64

function ComparedRun({
  label,
  run,
  isVertical,
  isDimmed = false,
}: {
  label: string
  run: ShapingPreviewRun
  isVertical: boolean
  isDimmed?: boolean
}) {
  return (
    <Stack gap={1} minW={0} align="flex-start">
      <Text fontSize="xs" color="mutedForeground">
        {label}
      </Text>
      <Box opacity={isDimmed ? 0.5 : 1} maxW="100%">
        <ShapedRunSvg
          glyphs={run.glyphs}
          unitsPerEm={run.unitsPerEm}
          size={RUN_SIZE}
          direction={isVertical ? 'ttb' : 'ltr'}
          fitWidth
        />
      </Box>
    </Stack>
  )
}

export function FeatureComparison({
  fontData,
  isExported,
  state,
  tag,
}: FeatureComparisonProps) {
  const { t } = useTranslation()
  const [initialSample] = useState(() =>
    buildFeatureSample(fontData, state, tag)
  )
  const [hasEditedText, setHasEditedText] = useState(false)
  const isVertical = isVerticalFeature(tag)
  const preview = useShapingPreview({
    fontData,
    openTypeFeatures: state,
    onlyFeature: tag,
    initialText: initialSample.text,
    initialDirection: isVertical ? 'ttb' : 'ltr',
    initialLanguageOptionId:
      findShapingLanguage(state, initialSample.language)?.id ?? null,
  })

  // A feature without rules gets its sample with the first rule.
  if (!hasEditedText && !preview.text) {
    const { text } = buildFeatureSample(fontData, state, tag)
    if (text) {
      preview.setText(text)
    }
  }

  const { before, after } = preview
  return (
    <Stack gap={3}>
      <Input
        size="sm"
        fontFamily="glyph"
        value={preview.text}
        placeholder={t('projectControl.shapingPreviewPlaceholder')}
        aria-label={t('featureWorkspace.comparisonText')}
        onChange={(event) => {
          setHasEditedText(true)
          preview.setText(event.target.value)
        }}
      />
      {!preview.text.trim() ? (
        <Text fontSize="sm" color="mutedForeground">
          {t('featureWorkspace.comparisonEmpty')}
        </Text>
      ) : preview.fontStatus.state === 'error' ? (
        <Text fontSize="xs" color="red.600" fontFamily="mono">
          {t('projectControl.shapingCompileFailed')}:{' '}
          {preview.fontStatus.message}
        </Text>
      ) : preview.shapeError ? (
        <Text fontSize="xs" color="red.600" fontFamily="mono">
          {preview.shapeError}
        </Text>
      ) : before && after ? (
        <Stack
          direction={isVertical ? 'row' : 'column'}
          gap={isVertical ? 8 : 3}
          bg="background"
          borderRadius="sm"
          p={3}
          maxH="420px"
          overflow="auto"
        >
          <ComparedRun
            label={t('featureWorkspace.comparisonOff')}
            run={before}
            isVertical={isVertical}
            isDimmed
          />
          <ComparedRun
            label={t('featureWorkspace.comparisonOn', {
              feature: getFeatureName(t, tag),
            })}
            run={after}
            isVertical={isVertical}
          />
        </Stack>
      ) : (
        <Spinner size="sm" color="mutedForeground" />
      )}
      {!isExported ? (
        <Text fontSize="xs" color="mutedForeground">
          {t('featureWorkspace.comparisonNotExported')}
        </Text>
      ) : before && after && hasSameShape(before, after) ? (
        <Text fontSize="xs" color="mutedForeground">
          {t('featureWorkspace.comparisonSame')}
        </Text>
      ) : null}
    </Stack>
  )
}
