import { FeatureRuleList } from '@/features/common/openTypeFeatures/components/rules/FeatureRuleList'
import { FeaCodeEditor } from '@/features/common/openTypeFeatures/components/FeaCodeEditor'
import {
  Badge,
  Button,
  HStack,
  SimpleGrid,
  Stack,
  Text,
  Field,
} from '@chakra-ui/react'
import { useState } from 'react'
import {
  Metric,
  SourceSectionsDocument,
} from '@/features/common/openTypeFeatures/components/OpenTypeDocumentPrimitives'
import {
  deriveOpenTypeSourceSectionRecords,
  type FeatureRecord,
  type GeneratedFeaSourceMap,
  type OpenTypeFeaturesState,
  type OpenTypeTableTag,
} from '@/lib/openTypeFeatures'
import { useTranslation } from 'react-i18next'
import type { FontData } from '@/domain'

export function FeatureDocument({
  feature,
  generatedFea,
  state,
  fontData,
  onStateChange,
}: {
  feature: FeatureRecord
  generatedFea: {
    sourceMap: GeneratedFeaSourceMap
    text: string
  }
  state: OpenTypeFeaturesState
  // Present where the visual editor should offer a glyph picker.
  fontData?: FontData | null
  onStateChange?: (next: OpenTypeFeaturesState) => void
}) {
  const { t } = useTranslation()
  const [mode, setMode] = useState<'rules' | 'code'>('rules')
  const featureFea = extractGeneratedFeaForFeature(generatedFea, feature.id)

  return (
    <Stack gap={4}>
      <HStack gap={1}>
        {(['rules', 'code'] as const).map((option) => (
          <Button
            key={option}
            size="xs"
            variant={mode === option ? 'solid' : 'ghost'}
            aria-pressed={mode === option}
            onClick={() => setMode(option)}
          >
            {t(
              option === 'rules'
                ? 'featureWorkspace.paneRules'
                : 'projectControl.featureModeCode'
            )}
          </Button>
        ))}
      </HStack>
      {mode === 'rules' && onStateChange ? (
        <FeatureRuleList
          key={feature.id}
          feature={feature}
          fontData={fontData ?? null}
          state={state}
          onStateChange={onStateChange}
        />
      ) : (
        <Field.Root>
          <Field.Label textStyle="label">
            {t('projectControl.featureBlock')}
          </Field.Label>
          <FeaCodeEditor
            value={featureFea || t('projectControl.noFeatureBlock')}
            readOnly
            minHeight="360px"
            aria-label={t('projectControl.featureBlock')}
          />
        </Field.Root>
      )}
    </Stack>
  )
}

export function TableDocument({
  state,
  table,
}: {
  state: OpenTypeFeaturesState
  table: OpenTypeTableTag
}) {
  const { t } = useTranslation()
  const lookups = state.lookups.filter((lookup) => lookup.table === table)
  const unsupportedLookups = state.unsupportedLookups.filter(
    (lookup) => lookup.table === table
  )
  const sourceSectionRecords = deriveOpenTypeSourceSectionRecords(state).filter(
    (group) => group.section.table === table
  )

  return (
    <Stack gap={4}>
      <SimpleGrid columns={{ base: 1, md: 3 }} gap={3}>
        <Metric label={t('projectControl.lookups')} value={lookups.length} />
        <Metric
          label={t('projectControl.unsupported')}
          value={unsupportedLookups.length}
        />
        <Metric
          label={t('projectControl.sourceSections')}
          value={sourceSectionRecords.length}
        />
      </SimpleGrid>
      <Stack gap={2}>
        <Text fontSize="sm" fontWeight="semibold">
          {t('projectControl.lookups')}
        </Text>
        {lookups.length === 0 ? (
          <Text fontSize="sm" color="mutedForeground">
            {t('projectControl.none')}
          </Text>
        ) : (
          lookups.map((lookup) => (
            <HStack
              key={lookup.id}
              justify="space-between"
              borderTopWidth="1px"
              pt={2}
              align="flex-start"
              gap={3}
            >
              <Stack gap={1} minW={0}>
                <Text fontFamily="mono" fontWeight="900" lineClamp={1}>
                  {lookup.name}
                </Text>
                <HStack wrap="wrap" gap={1}>
                  <Badge>{lookup.lookupType}</Badge>
                  <Badge variant="outline">{lookup.origin}</Badge>
                  {lookup.editable ? (
                    <Badge colorPalette="green">
                      {t('projectControl.editable')}
                    </Badge>
                  ) : null}
                </HStack>
              </Stack>
              <Badge flexShrink={0}>
                {lookup.rules.length} {t('projectControl.rules')}
              </Badge>
            </HStack>
          ))
        )}
      </Stack>
      <SourceSectionsDocument
        emptyText={t('projectControl.noSourceSections')}
        sourceSectionRecords={sourceSectionRecords}
      />
    </Stack>
  )
}

function extractGeneratedFeaForFeature(
  generatedFea: { sourceMap: GeneratedFeaSourceMap; text: string },
  featureId: string
) {
  const entry = generatedFea.sourceMap.entries.find(
    (sourceMapEntry) => sourceMapEntry.featureId === featureId
  )
  if (!entry) return ''

  const lines = generatedFea.text.split('\n')
  const startIndex = Math.max(entry.lineStart - 2, 0)
  return lines.slice(startIndex, entry.lineEnd).join('\n')
}
