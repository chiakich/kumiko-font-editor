import { Box, Text } from '@chakra-ui/react'
import { useTranslation } from 'react-i18next'
import type { FontData } from '@/domain'
import type { OpenTypeFeaturesState } from '@/lib/openTypeFeatures'
import { isRawFeatureTextClassified } from '@/lib/openTypeFeatures/rawFeatureSnippets'
import { isFeatureTagEnabled } from '@/features/common/openTypeFeatures/utils/featureEnablement'
import { getFeatureName } from '@/features/common/openTypeFeatures/utils/featureName'
import { ExportSwitch } from '@/features/featureWorkspace/ExportSwitch'
import { FeatureComparison } from '@/features/featureWorkspace/FeatureComparison'
import {
  SidePanelCard,
  WorkspaceCenter,
  WorkspaceSidePanel,
} from '@/features/featureWorkspace/WorkspaceFrame'

interface RawFeatureViewProps {
  state: OpenTypeFeaturesState
  fontData: FontData
  tag: string
  onStateChange: (next: OpenTypeFeaturesState) => void
}

export function RawFeatureView({
  state,
  fontData,
  tag,
  onStateChange,
}: RawFeatureViewProps) {
  const { t } = useTranslation()
  const snippets = (state.rawFeatureSnippets ?? []).filter(
    (snippet) => snippet.kind === 'feature' && snippet.tag === tag
  )
  return (
    <>
      <WorkspaceCenter
        title={getFeatureName(t, tag)}
        tag={tag}
        hint={
          isRawFeatureTextClassified(state)
            ? undefined
            : t('featureWorkspace.rawFeatureHint')
        }
      >
        {snippets.map((snippet) => (
          <Box
            key={snippet.id}
            as="pre"
            bg="card"
            borderRadius="sm"
            p={4}
            fontSize="xs"
            fontFamily="mono"
            whiteSpace="pre-wrap"
            overflowWrap="anywhere"
          >
            {snippet.text}
          </Box>
        ))}
      </WorkspaceCenter>

      <WorkspaceSidePanel>
        <SidePanelCard isPrimary title={t('featureWorkspace.comparison')}>
          <FeatureComparison
            fontData={fontData}
            isExported={isFeatureTagEnabled(state, tag)}
            state={state}
            tag={tag}
          />
        </SidePanelCard>
        <SidePanelCard title={t('featureWorkspace.featureSettings')}>
          {isRawFeatureTextClassified(state) ? (
            <Text fontSize="xs" color="mutedForeground">
              {t('featureWorkspace.rawFeatureLeftOut')}
            </Text>
          ) : snippets.length > 0 ? (
            <ExportSwitch
              state={state}
              tag={tag}
              onStateChange={onStateChange}
            />
          ) : (
            <Text fontSize="xs" color="mutedForeground">
              {t('featureWorkspace.rawFeatureNoSwitch')}
            </Text>
          )}
        </SidePanelCard>
      </WorkspaceSidePanel>
    </>
  )
}
