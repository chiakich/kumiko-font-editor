import { getCharacterFont } from '@/design/typography'
import {
  Box,
  Button,
  HStack,
  Separator,
  SimpleGrid,
  Spinner,
  Stack,
  Tag,
  Text,
} from '@chakra-ui/react'
import { useMemo, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import type { FontData, GlyphData } from '@/domain'
import { useStore } from '@/store'
import type { QualityScope } from '@/lib/qualityCheck/qualityLint'
import {
  getGlyphCharacter,
  isHanGlyph,
} from '@/lib/qualityCheck/hanClassification'
import { resolveFontGlyphs } from '@/lib/qualityCheck/resolvedGlyph'
import {
  buildGlyphGeometrySample,
  type GlyphGeometrySample,
} from '@/lib/qualityCheck/glyphSampling'
import { useQualityAnalysis } from '@/features/common/qualityCheck/hooks/useQualityAnalysis'
import {
  dismissEvaluation,
  listDismissedGlyphIds,
  restoreDismissed,
  useQualityDismissals,
} from '@/features/common/qualityCheck/hooks/useQualityDismissals'
import { withoutDismissed } from '@/lib/qualityCheck/qualityDismissals'
import { usePreviewGlyphMap } from '@/features/common/qualityCheck/hooks/usePreviewGlyphMap'
import {
  RADAR_RELIABLE_SAMPLES,
  RADAR_SUSPECT_SCORE,
  type RadarGlyphEvaluation,
} from '@/lib/qualityCheck/qualityRadar'
import {
  DistributionRow,
  GlyphSideTable,
  RadarScoreTile,
  StructureRangeSvg,
  SuspectRow,
} from '@/features/common/qualityCheck/components/structurePanel/StructurePanelParts'
import { STRUCTURE_SIDES } from '@/features/common/qualityCheck/components/structurePanel/structurePanelConstants'

interface StructurePanelProps {
  fontData: FontData | null
  scopedGlyphs: GlyphData[]
  scope: QualityScope
  onLocateGlyph: (glyphId: string) => void
}

export function StructurePanel({
  fontData,
  scopedGlyphs,
  scope,
  onLocateGlyph,
}: StructurePanelProps) {
  const { t } = useTranslation()
  const referenceData = useStore((state) =>
    state.referenceFontResidualEnabled &&
    state.referenceFontResidualStatus === 'ready'
      ? (state.referenceFontResidualData ?? undefined)
      : undefined
  )
  // 母體分析在 Worker 背景跑（解析在主執行緒做一次，重計算丟背景）。
  const { analysis, isAnalyzing } = useQualityAnalysis(
    fontData,
    true,
    referenceData
  )
  const baseline = analysis?.baseline ?? null
  const radar = analysis?.radar ?? null
  const isFocusedScope = scope !== 'font'

  const scopedSamples = useMemo(() => {
    if (!fontData || !baseline || !isFocusedScope) {
      return []
    }
    const resolvedFont = resolveFontGlyphs(fontData)
    return scopedGlyphs
      .filter((glyph) => isHanGlyph(glyph))
      .map((glyph) =>
        buildGlyphGeometrySample(
          resolvedFont.glyphs[glyph.id],
          resolvedFont.glyphs,
          baseline.bodyBox
        )
      )
      .filter((sample): sample is GlyphGeometrySample => sample !== null)
  }, [baseline, fontData, isFocusedScope, scopedGlyphs])

  const dismissals = useQualityDismissals()
  const evaluations = useMemo(() => {
    const candidates = isFocusedScope
      ? scopedGlyphs
          .map((glyph) => radar?.evaluationByGlyphId.get(glyph.id))
          .filter(
            (evaluation): evaluation is RadarGlyphEvaluation =>
              evaluation !== undefined
          )
      : (radar?.suspects ?? [])
    return candidates
      .map((entry) => withoutDismissed(entry, dismissals[entry.glyphId]))
      .sort((left, right) => right.score - left.score)
  }, [dismissals, isFocusedScope, radar, scopedGlyphs])
  const suspects = useMemo(
    () => evaluations.filter(({ score }) => score >= RADAR_SUSPECT_SCORE),
    [evaluations]
  )
  const visibleEvaluations = useMemo(
    () => (isFocusedScope ? evaluations : suspects.slice(0, 50)),
    [evaluations, isFocusedScope, suspects]
  )
  const dismissedGlyphIds = useMemo(
    () =>
      listDismissedGlyphIds(dismissals, 'comparison').filter((glyphId) =>
        radar?.evaluationByGlyphId.has(glyphId)
      ),
    [dismissals, radar]
  )

  const [expandedGlyphId, setExpandedGlyphId] = useState<string | null>(null)

  // 字元 → glyphId：同組參照字要能點開預覽/定位
  const glyphIdByCharacter = useMemo(() => {
    const map = new Map<string, string>()
    if (!fontData) {
      return map
    }
    for (const glyph of Object.values(fontData.glyphs)) {
      const character = getGlyphCharacter(glyph, '')
      if (character && !map.has(character)) {
        map.set(character, glyph.id)
      }
    }
    return map
  }, [fontData])

  // 需要輪廓預覽的字形：可疑字本身 + 各 reason 的同組參照字
  const previewGlyphIds = useMemo(() => {
    const ids = new Set<string>()
    for (const evaluation of visibleEvaluations) {
      ids.add(evaluation.glyphId)
      for (const reason of evaluation.reasons.slice(0, 4)) {
        for (const character of reason.peerCharacters ?? []) {
          const glyphId = glyphIdByCharacter.get(character)
          if (glyphId) {
            ids.add(glyphId)
          }
        }
      }
    }
    return [...ids]
  }, [glyphIdByCharacter, visibleEvaluations])
  const previewGlyphMap = usePreviewGlyphMap(previewGlyphIds)

  if (!baseline) {
    return (
      <Box borderWidth={1} borderColor="border" bg="card" p={6}>
        {isAnalyzing ? (
          <HStack gap={3}>
            <Spinner size="sm" color="primary" />
            <Text fontSize="sm" color="mutedForeground" fontWeight="800">
              {t('qualityCheck.structure.analyzing')}
            </Text>
          </HStack>
        ) : (
          <Text fontSize="sm" color="mutedForeground" fontWeight="800">
            {t('qualityCheck.structure.noOutlines')}
          </Text>
        )}
      </Box>
    )
  }

  return (
    <Stack gap={4}>
      {!isFocusedScope && radar ? (
        <SimpleGrid columns={{ base: 2, md: 5 }} gap={3}>
          <RadarScoreTile
            label={t('qualityCheck.structure.overall')}
            score={radar.overallScore}
            detail={t('qualityCheck.samples', { count: radar.sampleCount })}
            emphasized
          />
          {radar.dimensionScores.map((entry) => (
            <RadarScoreTile
              key={entry.dimension}
              label={t(`qualityCheck.structure.dimension.${entry.dimension}`)}
              score={entry.score}
              detail={t('qualityCheck.structure.outliers', {
                count: entry.outlierCount,
              })}
            />
          ))}
        </SimpleGrid>
      ) : !radar ? (
        <Box borderWidth={1} borderColor="border" bg="card" p={4}>
          <Text fontSize="sm" color="mutedForeground">
            {t('qualityCheck.structure.tooFew')}
          </Text>
        </Box>
      ) : null}
      {radar && radar.sampleCount < RADAR_RELIABLE_SAMPLES ? (
        <Text fontSize="sm" color="mutedForeground">
          {t('qualityCheck.structure.unreliable', {
            count: RADAR_RELIABLE_SAMPLES,
          })}
        </Text>
      ) : null}
      {isFocusedScope ? (
        <Text fontSize="sm" color="mutedForeground">
          {t('qualityCheck.structure.scopeIntro', {
            count: baseline.sampleCount,
          })}
        </Text>
      ) : (
        <Text fontSize="sm" color="mutedForeground">
          <Trans
            i18nKey="qualityCheck.structure.intro"
            values={{ count: baseline.sampleCount }}
            components={{ b: <b /> }}
          />
        </Text>
      )}
      <HStack align="flex-start" gap={6} flexWrap="wrap">
        <StructureRangeSvg baseline={baseline} />
        <Stack gap={3} flex={1} minW="260px">
          {STRUCTURE_SIDES.map((side) => (
            <Box
              key={side}
              borderWidth={1}
              borderColor="border"
              bg="card"
              p={3}
            >
              <Text
                textTransform="capitalize"
                fontSize="xs"
                fontWeight="900"
                mb={2}
              >
                {t(`radarAdvice.side.${side}`)}
              </Text>
              <Stack gap={1}>
                <DistributionRow
                  label={t('qualityCheck.structure.framing')}
                  colorScheme="pink"
                  distribution={baseline.sides[side].framing}
                />
                <DistributionRow
                  label={t('qualityCheck.structure.branching')}
                  colorScheme="blue"
                  distribution={baseline.sides[side].branching}
                />
              </Stack>
            </Box>
          ))}
          {baseline.centerOffsetMedian !== null ? (
            <Tag.Root size="sm" w="fit-content">
              {t('qualityCheck.structure.centerOffset', {
                value: baseline.centerOffsetMedian,
              })}
            </Tag.Root>
          ) : null}
        </Stack>
      </HStack>
      {isFocusedScope ? (
        <Stack gap={3}>
          <Text fontSize="sm" fontWeight="900">
            {t('qualityCheck.structure.scopedSides', {
              count: scopedSamples.length,
            })}
          </Text>
          {scopedSamples.length === 0 ? (
            <Box borderWidth={1} borderColor="border" bg="card" p={4}>
              <Text fontSize="sm" color="mutedForeground">
                {t('qualityCheck.structure.nothingInScope')}
              </Text>
            </Box>
          ) : (
            scopedSamples.map((sample) => (
              <Box
                key={sample.glyphId}
                borderWidth={1}
                borderColor="border"
                bg="card"
                p={3}
              >
                <HStack justify="space-between" mb={2}>
                  <HStack gap={3}>
                    <Text
                      fontFamily={getCharacterFont(sample.character, 'glyph')}
                      fontSize="2xl"
                      lineHeight={1}
                    >
                      {sample.character}
                    </Text>
                    <Text fontFamily="mono" fontSize="xs" fontWeight="900">
                      {sample.glyphName}
                    </Text>
                  </HStack>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => onLocateGlyph(sample.glyphId)}
                  >
                    {t('qualityCheck.locate')}
                  </Button>
                </HStack>
                <GlyphSideTable sample={sample} />
              </Box>
            ))
          )}
        </Stack>
      ) : null}
      {radar ? (
        <Box borderWidth={1} borderColor="border" bg="card">
          <HStack justify="space-between" px={3} py={2} bg="muted">
            <Text fontSize="sm" fontWeight="900">
              {isFocusedScope
                ? t('qualityCheck.structure.scopedOutliers')
                : t('qualityCheck.structure.suspects')}
            </Text>
            <HStack gap={2}>
              <Tag.Root
                size="sm"
                colorPalette={suspects.length > 0 ? 'orange' : 'green'}
              >
                {isFocusedScope
                  ? t('qualityCheck.structure.outlierCount', {
                      count: suspects.length,
                    })
                  : t('qualityCheck.structure.suspectCount', {
                      count: suspects.length,
                    })}
              </Tag.Root>
            </HStack>
          </HStack>
          {visibleEvaluations.length === 0 ? (
            <Box p={4}>
              <Text fontSize="sm" color="mutedForeground">
                {isFocusedScope
                  ? t('qualityCheck.structure.nothingToAnalyze')
                  : t('qualityCheck.structure.noSuspects')}
              </Text>
            </Box>
          ) : (
            <Stack gap={0} align="stretch">
              {visibleEvaluations.map((evaluation, index) => (
                <SuspectRow
                  key={evaluation.glyphId}
                  evaluation={evaluation}
                  rank={isFocusedScope ? null : index + 1}
                  glyphMap={previewGlyphMap}
                  glyphIdByCharacter={glyphIdByCharacter}
                  expanded={expandedGlyphId === evaluation.glyphId}
                  onToggleExpanded={(glyphId) =>
                    setExpandedGlyphId((current) =>
                      current === glyphId ? null : glyphId
                    )
                  }
                  onDismiss={dismissEvaluation}
                  onLocateGlyph={onLocateGlyph}
                />
              ))}
              <Separator />
              {!isFocusedScope &&
              suspects.length > visibleEvaluations.length ? (
                <Text fontSize="xs" color="mutedForeground" px={3} py={2}>
                  {t('qualityCheck.structure.moreSuspects', {
                    count: suspects.length - visibleEvaluations.length,
                  })}
                </Text>
              ) : null}
            </Stack>
          )}
          {!isFocusedScope && dismissedGlyphIds.length > 0 ? (
            <HStack justify="space-between" px={3} py={2}>
              <Text fontSize="xs" color="mutedForeground">
                {t('qualityCheck.structure.dismissed', {
                  count: dismissedGlyphIds.length,
                })}
              </Text>
              <Button
                size="xs"
                variant="ghost"
                onClick={() =>
                  restoreDismissed(dismissedGlyphIds, 'comparison')
                }
              >
                {t('qualityCheck.structure.restoreAll')}
              </Button>
            </HStack>
          ) : null}
        </Box>
      ) : null}
    </Stack>
  )
}
