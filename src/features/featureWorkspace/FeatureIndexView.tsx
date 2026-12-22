import {
  Badge,
  Box,
  Button,
  Grid,
  HStack,
  Spinner,
  Stack,
  Text,
} from '@chakra-ui/react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  appendRawFeatureText,
  groupByFeature,
  listConflictingFeatures,
  type AutoFeatureSuggestion,
  type FeatureDiagnostic,
  type OpenTypeFeaturesState,
} from '@/lib/openTypeFeatures'
import type { FontData } from '@/domain'
import { useStore } from '@/store'
import { getMasterKerningPairs } from '@/lib/kerning/resolveKerning'
import { AutoFeatureSuggestions } from '@/features/common/openTypeFeatures/components/AutoFeatureSuggestions'
import { ShapedRunSvg } from '@/features/common/openTypeFeatures/components/ShapedRunSvg'
import { getFeatureName } from '@/features/common/openTypeFeatures/utils/featureName'
import {
  listWorkspaceFeatures,
  type WorkspaceFeatureRow,
} from '@/features/featureWorkspace/workspaceFeatureModel'
import {
  useFeatureSpecimens,
  type FeatureSpecimen,
} from '@/features/featureWorkspace/useFeatureSpecimens'
import {
  SidePanelCard,
  WorkspaceCenter,
  WorkspaceSidePanel,
} from '@/features/featureWorkspace/WorkspaceFrame'

interface FeatureIndexViewProps {
  state: OpenTypeFeaturesState
  fontData: FontData
  diagnostics: FeatureDiagnostic[]
  suggestions: AutoFeatureSuggestion[]
  onStateChange: (next: OpenTypeFeaturesState) => void
  onOpenRow: (row: WorkspaceFeatureRow) => void
  onAcceptSuggestion: (suggestion: AutoFeatureSuggestion) => void
  onIgnoreSuggestion: (suggestion: AutoFeatureSuggestion) => void
}

const SPECIMEN_SIZE = 44

// The specimen sheet: every feature demonstrates itself with a sample shaped
// from its own rules, so scanning the page answers "what does each feature do".
export function FeatureIndexView({
  state,
  fontData,
  diagnostics,
  suggestions,
  onStateChange,
  onOpenRow,
  onAcceptSuggestion,
  onIgnoreSuggestion,
}: FeatureIndexViewProps) {
  const { t } = useTranslation()
  const activeMasterId = useStore((store) => store.activeMasterId)
  const feaFileInputRef = useRef<HTMLInputElement | null>(null)
  const [conflict, setConflict] = useState<{
    text: string
    tags: string[]
  } | null>(null)
  const attachFeaFile = async (file: File) => {
    const text = await file.text()
    if (!text.trim()) {
      return
    }
    const tags = listConflictingFeatures(state, text)
    setConflict(tags.length > 0 ? { text, tags } : null)
    if (tags.length === 0) {
      onStateChange(appendRawFeatureText(state, text))
    }
  }
  const rows = listWorkspaceFeatures(state, diagnostics, {
    // The count next to the synthesized kern row follows the active master,
    // like the kern workbench it opens.
    projectKerningPairCount: getMasterKerningPairs(fontData, activeMasterId)
      .length,
    projectVerticalKerningPairCount: getMasterKerningPairs(
      fontData,
      activeMasterId,
      'vertical'
    ).length,
  })
  const specimens = useFeatureSpecimens({
    fontData,
    openTypeFeatures: state,
    enabled: rows.length > 0,
  })

  return (
    <>
      <WorkspaceCenter
        title={t('featureWorkspace.allFeatures')}
        hint={t(
          rows.length > 0
            ? 'featureWorkspace.indexIntro'
            : 'featureWorkspace.indexEmpty'
        )}
      >
        {groupByFeature(rows, (row) => row.tag).map(({ group, items }) => (
          <Stack key={group} gap={2}>
            <Text fontSize="sm" fontWeight="900">
              {t(`featureNames.groups.${group}`)}
            </Text>
            <Grid
              templateColumns="repeat(auto-fill, minmax(240px, 1fr))"
              gap={2}
            >
              {items.map((row) => (
                <FeatureCard
                  key={row.tag}
                  row={row}
                  specimen={specimens.byTag?.get(row.tag) ?? null}
                  isLoading={specimens.isLoading}
                  onOpen={() => onOpenRow(row)}
                />
              ))}
            </Grid>
          </Stack>
        ))}
      </WorkspaceCenter>

      <WorkspaceSidePanel>
        <SidePanelCard isPrimary title={t('featureWorkspace.moreTools')}>
          <Text fontSize="xs" color="mutedForeground">
            {t('featureWorkspace.attachFeaHint')}
          </Text>
          <input
            ref={feaFileInputRef}
            type="file"
            accept=".fea,text/plain"
            style={{ display: 'none' }}
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) {
                void attachFeaFile(file)
              }
            }}
          />
          <Button size="sm" onClick={() => feaFileInputRef.current?.click()}>
            {t('featureWorkspace.attachFeaFile')}
          </Button>
          {conflict ? (
            <Stack gap={2} role="alert">
              <Text fontSize="xs">
                {t('featureWorkspace.attachFeaConflict', {
                  tags: conflict.tags.join(', '),
                })}
              </Text>
              <HStack gap={2} wrap="wrap">
                {(
                  [
                    ['attachFeaUseFile', conflict.tags],
                    ['attachFeaKeepProject', []],
                  ] as const
                ).map(([label, replacedTags]) => (
                  <Button
                    key={label}
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      setConflict(null)
                      onStateChange(
                        appendRawFeatureText(state, conflict.text, [
                          ...replacedTags,
                        ])
                      )
                    }}
                  >
                    {t(`featureWorkspace.${label}`)}
                  </Button>
                ))}
              </HStack>
            </Stack>
          ) : null}
          <AutoFeatureSuggestions
            suggestions={suggestions}
            onAccept={onAcceptSuggestion}
            onIgnore={onIgnoreSuggestion}
          />
        </SidePanelCard>
        {(state.featureVariations ?? []).length > 0 ? (
          <Stack
            gap={2}
            p={3}
            borderWidth="1px"
            borderColor="controlBorder"
            borderRadius="md"
            bg="card"
          >
            <HStack gap={2}>
              <Text fontSize="xs" fontWeight={700}>
                {t('featureWorkspace.featureVariationsTitle')}
              </Text>
              <Badge size="sm" colorPalette="orange">
                {t('featureWorkspace.featureVariationsReadOnly')}
              </Badge>
            </HStack>
            <Text fontSize="10px" color="mutedForeground">
              {t('featureWorkspace.featureVariationsHint')}
            </Text>
            {(state.featureVariations ?? []).flatMap((summary) =>
              summary.records.map((record, recordIndex) => (
                <HStack
                  key={`${summary.table}_${recordIndex}`}
                  gap={2}
                  wrap="wrap"
                  fontFamily="mono"
                  fontSize="11px"
                >
                  <Badge size="sm" variant="outline">
                    {summary.table}
                  </Badge>
                  {record.conditions.length === 0 ? (
                    <Text color="mutedForeground">
                      {t('featureWorkspace.featureVariationsAlways')}
                    </Text>
                  ) : (
                    record.conditions.map((condition, conditionIndex) => (
                      <Text key={conditionIndex}>
                        {condition.axisTag ?? `axis#${condition.axisIndex}`} [
                        {condition.min.toFixed(2)} … {condition.max.toFixed(2)}]
                      </Text>
                    ))
                  )}
                  <Text color="mutedForeground">→</Text>
                  {record.substitutions.map((substitution, subIndex) => (
                    <Text key={subIndex}>
                      {substitution.featureTag ??
                        `feature#${substitution.featureIndex}`}{' '}
                      ({substitution.alternateLookupCount} lookups)
                    </Text>
                  ))}
                </HStack>
              ))
            )}
          </Stack>
        ) : null}
      </WorkspaceSidePanel>
    </>
  )
}

function FeatureCard({
  row,
  specimen,
  isLoading,
  onOpen,
}: {
  row: WorkspaceFeatureRow
  specimen: FeatureSpecimen | null
  isLoading: boolean
  onOpen: () => void
}) {
  const { t } = useTranslation()
  return (
    <Button
      variant="ghost"
      h="auto"
      p={4}
      bg="card"
      borderRadius="sm"
      flexDirection="column"
      alignItems="stretch"
      gap={3}
      opacity={row.enabled ? 1 : 0.6}
      onClick={onOpen}
    >
      <HStack gap={2}>
        <Text flex={1} minW={0} textAlign="left" lineClamp={1} fontWeight="900">
          {getFeatureName(t, row.tag)}
        </Text>
        {row.diagnosticsCount > 0 ? (
          <Badge size="sm" colorPalette="yellow">
            {row.diagnosticsCount}
          </Badge>
        ) : null}
        <Text fontFamily="mono" fontSize="xs" color="mutedForeground">
          {row.tag}
        </Text>
      </HStack>
      <HStack gap={3} h={`${SPECIMEN_SIZE}px`} overflow="hidden" minW={0}>
        {specimen ? (
          <>
            <Box opacity={0.45} minW={0}>
              <ShapedRunSvg
                glyphs={specimen.before.glyphs}
                unitsPerEm={specimen.before.unitsPerEm}
                size={SPECIMEN_SIZE}
                fitWidth
              />
            </Box>
            {specimen.changed ? (
              <>
                <Text color="mutedForeground" aria-hidden>
                  →
                </Text>
                <Box minW={0}>
                  <ShapedRunSvg
                    glyphs={specimen.after.glyphs}
                    unitsPerEm={specimen.after.unitsPerEm}
                    size={SPECIMEN_SIZE}
                    fitWidth
                  />
                </Box>
              </>
            ) : null}
          </>
        ) : isLoading ? (
          <Spinner size="xs" color="mutedForeground" />
        ) : (
          <Text fontSize="xs" color="mutedForeground">
            {t('featureWorkspace.noSpecimen')}
          </Text>
        )}
      </HStack>
      <Text fontSize="xs" color="mutedForeground" textAlign="left">
        {row.enabled
          ? t('featureWorkspace.ruleCount', { count: row.ruleCount })
          : t('featureWorkspace.notExported')}
        {specimen && !specimen.changed
          ? ` · ${t('featureWorkspace.specimenNoChange')}`
          : null}
      </Text>
    </Button>
  )
}
