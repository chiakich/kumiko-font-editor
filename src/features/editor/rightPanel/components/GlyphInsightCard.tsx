import { Box, Button, HStack, Spinner, Stack, Text } from '@chakra-ui/react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Switch } from '@/components/ui/switch'
import { FaultHabitNotes } from '@/features/common/qualityCheck/components/FaultHabitNotes'
import {
  dismissEvaluation,
  restoreDismissed,
} from '@/features/common/qualityCheck/hooks/useQualityDismissals'
import { Section } from '@/features/common/section/Section'
import { useInsightSummary } from '@/features/editor/insight/useInsightSummary'
import { OutlineMarkList } from '@/features/editor/outlineMarks/OutlineMarkList'
import { isFaultDismissal } from '@/lib/qualityCheck/glyphFaults'
import { RADAR_RELIABLE_SAMPLES } from '@/lib/qualityCheck/qualityRadar'
import type { RadarAdvice } from '@/lib/qualityCheck/radarAdvice'

const MAX_VISIBLE_ADVICES = 4

function AdviceRow({ advice }: { advice: RadarAdvice }) {
  const { t } = useTranslation()
  return (
    <Box>
      <HStack gap={2} align="flex-start">
        <Box
          mt="6px"
          boxSize="8px"
          borderRadius="full"
          flexShrink={0}
          bg={advice.severity === 'warning' ? 'red.400' : 'orange.300'}
        />
        <Stack gap={0.5}>
          <Text fontSize="sm" fontWeight="700">
            {advice.title}
          </Text>
          <Text fontSize="xs" color="mutedForeground" fontFamily="mono">
            {advice.detail}
          </Text>
          {advice.action ? (
            <Text fontSize="xs" color="mutedForeground">
              {t('editor.insight.action', { action: advice.action })}
            </Text>
          ) : null}
        </Stack>
      </HStack>
    </Box>
  )
}

export function GlyphInsightCard() {
  const { t } = useTranslation()
  const {
    insight,
    glyphId,
    outline: { shown: faults, habits, isCounting, markedKinds },
    dismissals,
    dismissed,
    evaluation,
    advices,
    isSuspect,
  } = useInsightSummary()
  const hasNotes = isCounting || habits.length > 0
  const waved = dismissals[insight.evaluation?.glyphId ?? glyphId ?? '']
  const hasOnlyFaultsWaved =
    waved !== undefined && Object.keys(waved).every(isFaultDismissal)

  const [openedGlyphId, setOpenedGlyphId] = useState<string | null>(null)
  const isOpen = isSuspect || openedGlyphId === evaluation?.glyphId

  return (
    <Section
      title={t('editor.insight.title')}
      tabIndex={-1}
      outline="none"
      data-quality-card
    >
      {insight.status === 'idle' &&
      faults.length === 0 &&
      !waved &&
      !hasNotes ? (
        <Text fontSize="xs" color="mutedForeground">
          {t('editor.insight.nothingFound')}
        </Text>
      ) : null}
      {glyphId && faults.length > 0 ? (
        <Box mb={insight.status === 'idle' ? 0 : 3}>
          <OutlineMarkList glyphId={glyphId} faults={faults} />
        </Box>
      ) : null}
      {hasNotes ? (
        <Stack gap={1} mb={insight.status === 'idle' ? 0 : 3}>
          <FaultHabitNotes
            habits={habits}
            isCounting={isCounting}
            markedKinds={markedKinds}
          />
        </Stack>
      ) : null}
      {insight.status === 'idle' ? null : insight.status === 'analyzing' ? (
        <HStack gap={2}>
          <Spinner size="xs" />
          <Text fontSize="xs" color="mutedForeground">
            {t('editor.insight.analyzing')}
          </Text>
        </HStack>
      ) : insight.status === 'insufficient' ? (
        <Text fontSize="xs" color="mutedForeground">
          {t('editor.insight.tooFew')}
        </Text>
      ) : (
        <Stack gap={3}>
          {!evaluation ? (
            <Text fontSize="xs" color="mutedForeground">
              {t('editor.insight.isPart')}
            </Text>
          ) : advices.length === 0 ? (
            dismissed && !hasOnlyFaultsWaved ? null : (
              <Text fontSize="xs" color="mutedForeground">
                {t('editor.insight.usual')}
              </Text>
            )
          ) : !isOpen ? (
            <HStack justify="space-between">
              <Text fontSize="xs" color="mutedForeground">
                {t('editor.insight.mostlyUsual')}
              </Text>
              <Button
                size="xs"
                variant="ghost"
                flexShrink={0}
                onClick={() => setOpenedGlyphId(evaluation.glyphId)}
              >
                {t('editor.insight.showMinor', { count: advices.length })}
              </Button>
            </HStack>
          ) : (
            <Stack gap={2.5}>
              {isSuspect ? null : (
                <Text fontSize="xs" color="mutedForeground">
                  {t('editor.insight.minorNote')}
                </Text>
              )}
              {advices.slice(0, MAX_VISIBLE_ADVICES).map((advice) => (
                <AdviceRow
                  key={advice.key}
                  advice={
                    isSuspect ? advice : { ...advice, severity: 'notice' }
                  }
                />
              ))}
              {advices.length > MAX_VISIBLE_ADVICES ? (
                <Text fontSize="xs" color="mutedForeground">
                  {t('editor.insight.more', {
                    count: advices.length - MAX_VISIBLE_ADVICES,
                  })}
                </Text>
              ) : null}
              <Button
                size="xs"
                variant="outline"
                alignSelf="flex-start"
                onClick={() => dismissEvaluation(evaluation)}
              >
                {t('editor.insight.dismiss')}
              </Button>
            </Stack>
          )}
          {evaluation && insight.sampleCount < RADAR_RELIABLE_SAMPLES ? (
            <Text fontSize="xs" color="mutedForeground">
              {t('editor.insight.fewSamples', { count: insight.sampleCount })}
            </Text>
          ) : null}
          <HStack justify="space-between">
            <Text fontSize="xs" fontWeight="700">
              {t('editor.insight.showBands')}
            </Text>
            <Switch
              size="sm"
              aria-label={t('editor.insight.showBands')}
              checked={insight.showBands}
              onCheckedChange={(details) =>
                insight.setShowBands(details.checked)
              }
            />
          </HStack>
        </Stack>
      )}
      {waved ? (
        <HStack justify="space-between" mt={3}>
          <Text fontSize="xs" color="mutedForeground">
            {hasOnlyFaultsWaved
              ? t('editor.outlineMarks.dismissed')
              : t('editor.insight.dismissedSome')}
          </Text>
          <Button
            size="xs"
            variant="ghost"
            flexShrink={0}
            onClick={() =>
              restoreDismissed([insight.evaluation?.glyphId ?? glyphId ?? ''])
            }
          >
            {t('editor.insight.restore')}
          </Button>
        </HStack>
      ) : null}
    </Section>
  )
}
