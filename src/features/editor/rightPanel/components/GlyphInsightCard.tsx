import {
  Badge,
  Box,
  HStack,
  Heading,
  Spinner,
  Stack,
  Text,
} from '@chakra-ui/react'
import { Switch } from '@/components/ui/switch'
import { useMemo } from 'react'
import {
  buildRadarAdvice,
  type RadarAdvice,
} from '@/lib/qualityCheck/radarAdvice'
import {
  RADAR_RELIABLE_SAMPLES,
  RADAR_SUSPECT_SCORE,
} from '@/lib/qualityCheck/qualityRadar'
import { useGlyphInsight } from '@/features/editor/insight/glyphInsight'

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
  const insight = useGlyphInsight()

  const advices = useMemo(
    () => insight.evaluation?.reasons.map(buildRadarAdvice) ?? [],
    [insight.evaluation]
  )
  // Same cut as the suspect list, so the card and the modal agree.
  const isSuspect = (insight.evaluation?.score ?? 0) >= RADAR_SUSPECT_SCORE

  if (insight.status === 'idle') {
    return null
  }

  return (
    <Box p={4} bg="card" borderRadius="sm">
      <HStack justify="space-between" mb={3}>
        <Heading size="sm" textTransform="uppercase" color="foreground">
          品質提示
        </Heading>
        {insight.status === 'ready' && insight.evaluation ? (
          <Badge colorPalette={isSuspect ? 'orange' : 'green'}>
            {isSuspect ? `${advices.length} 項建議` : '良好'}
          </Badge>
        ) : null}
      </HStack>
      {insight.status === 'analyzing' ? (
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
          {!insight.evaluation ? (
            <Text fontSize="xs" color="mutedForeground">
              部件字形天生偏向一側，不跟完整的字比較。
            </Text>
          ) : advices.length === 0 ? (
            <Text fontSize="xs" color="mutedForeground">
              這個字的邊界、比例、墨量與重心都落在這套字的常見範圍內。
            </Text>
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
            </Stack>
          )}
          {insight.evaluation &&
          insight.sampleCount < RADAR_RELIABLE_SAMPLES ? (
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
    </Box>
  )
}
