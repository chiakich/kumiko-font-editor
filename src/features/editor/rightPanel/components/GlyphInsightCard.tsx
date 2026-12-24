import {
  Badge,
  Box,
  Button,
  HStack,
  Heading,
  Spinner,
  Stack,
  Text,
} from '@chakra-ui/react'
import { Switch } from '@/components/ui/switch'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  buildRadarAdvice,
  type RadarAdvice,
} from '@/lib/qualityCheck/radarAdvice'
import {
  RADAR_RELIABLE_SAMPLES,
  RADAR_SUSPECT_SCORE,
} from '@/lib/qualityCheck/qualityRadar'
import { withoutDismissed } from '@/lib/qualityCheck/qualityDismissals'
import {
  dismissEvaluation,
  restoreDismissed,
  useQualityDismissals,
} from '@/features/common/qualityCheck/hooks/useQualityDismissals'
import { FaultHabitNotes } from '@/features/common/qualityCheck/components/FaultHabitNotes'
import { useGlyphInsight } from '@/features/editor/insight/glyphInsight'
import { OutlineMarkList } from '@/features/editor/outlineMarks/OutlineMarkList'
import { useOutlineFaults } from '@/features/editor/outlineMarks/useShownFaults'
import { isFaultDismissal } from '@/lib/qualityCheck/glyphFaults'
import { useStore } from '@/store'

const MAX_VISIBLE_ADVICES = 4

function AdviceRow({ advice }: { advice: RadarAdvice }) {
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
              建議：{advice.action}
            </Text>
          ) : null}
        </Stack>
      </HStack>
    </Box>
  )
}

export function GlyphInsightCard() {
  const { t } = useTranslation()
  const insight = useGlyphInsight()
  const glyphId = useStore((state) => state.selectedGlyphId)
  const {
    shown: faults,
    habits,
    isCounting,
    markedKinds,
  } = useOutlineFaults(glyphId)
  const hasNotes = isCounting || habits.length > 0

  const dismissals = useQualityDismissals()
  const dismissed = insight.evaluation
    ? dismissals[insight.evaluation.glyphId]
    : undefined
  const waved = dismissals[insight.evaluation?.glyphId ?? glyphId ?? '']
  const hasOnlyFaultsWaved =
    waved !== undefined && Object.keys(waved).every(isFaultDismissal)
  const evaluation = useMemo(
    () => insight.evaluation && withoutDismissed(insight.evaluation, dismissed),
    [dismissed, insight.evaluation]
  )
  const advices = useMemo(
    () => evaluation?.reasons.map(buildRadarAdvice) ?? [],
    [evaluation]
  )
  // Same cut as the suspect list, so the card and the modal agree.
  const isSuspect = (evaluation?.score ?? 0) >= RADAR_SUSPECT_SCORE

  const [openedGlyphId, setOpenedGlyphId] = useState<string | null>(null)
  const isOpen = isSuspect || openedGlyphId === evaluation?.glyphId

  if (insight.status === 'idle' && faults.length === 0 && !waved && !hasNotes) {
    return null
  }

  return (
    <Box
      p={4}
      bg="card"
      borderRadius="sm"
      tabIndex={-1}
      outline="none"
      data-quality-card
    >
      <HStack justify="space-between" mb={3}>
        <Heading size="sm" textTransform="uppercase" color="foreground">
          品質提示
        </Heading>
        {faults.length > 0 ? (
          <Badge colorPalette="red">
            {t('editor.outlineMarks.count', { count: faults.length })}
          </Badge>
        ) : hasNotes && !isSuspect ? null : insight.status === 'ready' &&
          evaluation ? (
          <Badge colorPalette={isSuspect ? 'orange' : 'green'}>
            {isSuspect ? `${advices.length} 項建議` : '良好'}
          </Badge>
        ) : null}
      </HStack>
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
            正在背景分析字體統計基準…
          </Text>
        </HStack>
      ) : insight.status === 'insufficient' ? (
        <Text fontSize="xs" color="mutedForeground">
          漢字樣本不足（需 20 個以上），尚無法跟群體比較。
        </Text>
      ) : (
        <Stack gap={3}>
          {!evaluation ? (
            <Text fontSize="xs" color="mutedForeground">
              部件字形天生偏向一側，不跟完整的字比較。
            </Text>
          ) : advices.length === 0 ? (
            dismissed && !hasOnlyFaultsWaved ? null : (
              <Text fontSize="xs" color="mutedForeground">
                這個字的邊界、比例、墨量與重心都落在這套字的常見範圍內。
              </Text>
            )
          ) : !isOpen ? (
            <HStack justify="space-between">
              <Text fontSize="xs" color="mutedForeground">
                整體在這套字的常見範圍內。
              </Text>
              <Button
                size="xs"
                variant="ghost"
                flexShrink={0}
                onClick={() => setOpenedGlyphId(evaluation.glyphId)}
              >
                看 {advices.length} 項輕微差異
              </Button>
            </HStack>
          ) : (
            <Stack gap={2.5}>
              {isSuspect ? null : (
                <Text fontSize="xs" color="mutedForeground">
                  整體在常見範圍內，以下是輕微差異，可以不處理。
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
                  其餘 {advices.length - MAX_VISIBLE_ADVICES} 項已省略。
                </Text>
              ) : null}
              <Button
                size="xs"
                variant="outline"
                alignSelf="flex-start"
                onClick={() => dismissEvaluation(evaluation)}
              >
                這不是問題
              </Button>
            </Stack>
          )}
          {evaluation && insight.sampleCount < RADAR_RELIABLE_SAMPLES ? (
            <Text fontSize="xs" color="mutedForeground">
              目前只有 {insight.sampleCount}{' '}
              個漢字可比較，部分項目還量不準，沒有提示不代表沒有問題。
            </Text>
          ) : null}
          <HStack justify="space-between">
            <Text fontSize="xs" fontWeight="700">
              在畫布顯示分布帶
            </Text>
            <Switch
              size="sm"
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
              : '已把部分差異標記為不是問題，偏得更多時才會再提示。'}
          </Text>
          <Button
            size="xs"
            variant="ghost"
            flexShrink={0}
            onClick={() =>
              restoreDismissed([insight.evaluation?.glyphId ?? glyphId ?? ''])
            }
          >
            還原
          </Button>
        </HStack>
      ) : null}
    </Box>
  )
}
