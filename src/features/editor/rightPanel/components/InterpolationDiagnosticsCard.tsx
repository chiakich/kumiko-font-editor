import {
  Badge,
  Box,
  Button,
  Heading,
  HStack,
  Stack,
  Text,
} from '@chakra-ui/react'
import { useTranslation } from 'react-i18next'
import { toaster } from '@/components/ui/toaster'
import type { GlyphData } from '@/domain'
import type { InterpolationDiagnostics } from '@/features/common/glyphInspector/hooks/useRightPanelModel'
import {
  describeCompatibilityIssue,
  describeMasterChange,
  listLayerNames,
} from '@/features/editor/masters/masterMessages'
import { useMasterRepair } from '@/features/editor/masters/useMasterRepair'
import { loadLayerWeights } from '@/features/editor/strokes/layerWeights'
import { getStroke } from '@/lib/strokes/stroke'
import { useStore } from '@/store'

interface InterpolationDiagnosticsCardProps {
  diagnostics: InterpolationDiagnostics | null
  glyph: GlyphData | null
}

const MAX_VISIBLE_ITEMS = 5

export function InterpolationDiagnosticsCard({
  diagnostics,
  glyph,
}: InterpolationDiagnosticsCardProps) {
  const { t } = useTranslation()
  const { repair, unmatchedIds } = useMasterRepair(glyph)
  const repairMasters = useStore((state) => state.repairMasters)

  const isUnclear = !repair && unmatchedIds.length > 0
  if (!glyph || (!diagnostics && !repair && !isUnclear)) {
    return null
  }

  const isBlocking = Boolean(diagnostics && !diagnostics.canInterpolate)
  const issues = diagnostics?.issues ?? []
  const problems = [
    ...issues.map((issue) => describeCompatibilityIssue(t, glyph, issue)),
    ...(diagnostics?.modelErrors ?? []).map(({ message }) => message),
  ]
  const remainingCount = problems.length - MAX_VISIBLE_ITEMS

  const runRepair = async () => {
    const layers = Object.values(glyph.layers ?? {})
    const hasStrokes = layers.some(({ paths }) => paths.some(getStroke))
    const done = repairMasters(
      glyph.id,
      repair?.kind === 'copy' && hasStrokes
        ? await loadLayerWeights(layers)
        : undefined
    )
    if (!done) {
      return
    }
    toaster.create({
      title: t(`masters.${done.kind}Done`, {
        names: listLayerNames(
          t,
          glyph,
          done.changes.map(({ layerId }) => layerId)
        ),
      }),
      type: 'success',
      duration: 4200,
      closable: true,
    })
  }

  return (
    <Box
      p={4}
      bg="card"
      border="1px solid"
      borderColor={isBlocking ? 'red.300' : 'orange.300'}
      borderRadius="sm"
    >
      <HStack justify="space-between" gap={2} mb={3} align="center">
        <Heading size="sm" color="foreground">
          {t('editor.interpolationDiagnostics')}
        </Heading>
        <Badge colorPalette={isBlocking ? 'red' : 'orange'} fontSize="2xs">
          {isBlocking
            ? t('editor.interpolationBlocking')
            : t('editor.interpolationWarning')}
        </Badge>
      </HStack>
      <Stack gap={2} fontSize="xs" color="foreground">
        {diagnostics?.isFallback ? (
          <Text>
            {t('editor.interpolationFallback', {
              layer: diagnostics.baseLayerName ?? t('editor.default'),
            })}
          </Text>
        ) : null}
        {problems.length > 0 ? (
          <Stack as="ul" gap={1} pl={4} listStyleType="disc">
            {problems.slice(0, MAX_VISIBLE_ITEMS).map((problem, index) => (
              <li key={`${index}-${problem}`}>{problem}</li>
            ))}
          </Stack>
        ) : null}
        {remainingCount > 0 ? (
          <Text color="mutedForeground">
            {t('editor.interpolationMoreDiagnostics', {
              count: remainingCount,
            })}
          </Text>
        ) : null}
        {repair ? (
          <>
            <Text>
              {t(
                isBlocking || repair.kind === 'copy'
                  ? `masters.${repair.kind}Hint`
                  : 'masters.crossedHint'
              )}
            </Text>
            <Stack as="ul" gap={1} pl={4} listStyleType="disc">
              {repair.changes.map((change) => (
                <li key={change.layerId}>
                  {describeMasterChange(t, glyph, change)}
                </li>
              ))}
            </Stack>
            <Button size="sm" variant="outline" w="100%" onClick={runRepair}>
              {t(`masters.${repair.kind}`)}
            </Button>
          </>
        ) : isBlocking && issues.length > 0 ? (
          <Text>{t('masters.byHand')}</Text>
        ) : null}
        {isUnclear ? (
          <Text>
            {t('masters.crossedUnclear', {
              names: listLayerNames(t, glyph, unmatchedIds),
            })}
          </Text>
        ) : null}
        {repair || (isBlocking && issues.length > 0) ? (
          <Text color="mutedForeground">{t('masters.untilThen')}</Text>
        ) : null}
      </Stack>
    </Box>
  )
}
