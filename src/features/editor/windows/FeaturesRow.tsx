import { Box } from '@chakra-ui/react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { listGlyphFeatures } from '@/features/common/openTypeFeatures/utils/glyphRules'
import { RowButton, type RowState } from '@/features/editor/windows/FoldedRow'
import { showPage } from '@/features/editor/windows/windowStore'
import { useStore } from '@/store'

const useFeatureState = (glyphId: string): RowState | null => {
  const { t } = useTranslation()
  const features = useStore((state) => state.fontData?.openTypeFeatures)
  const count = useMemo(
    () =>
      features
        ? new Set(
            listGlyphFeatures(features, glyphId).map(
              ({ feature }) => feature.tag
            )
          ).size
        : 0,
    [features, glyphId]
  )
  return count > 0 ? { text: t('editor.windows.features', { count }) } : null
}

export function FeaturesRow({ glyphId }: { glyphId: string }) {
  const { t } = useTranslation()
  return (
    <Box data-row="features" display="flex">
      <RowButton
        label={t('editor.windows.featuresAndKerning')}
        state={useFeatureState(glyphId)}
        onClick={() => showPage('features')}
      />
    </Box>
  )
}
