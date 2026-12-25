import { Box, Button, HStack, Input, Stack, Tag, Text } from '@chakra-ui/react'
import { Switch } from '@/components/ui/switch'
import { useMemo, useState } from 'react'
import type { FontData, GlyphData } from '@/domain'
import { ProofLineSvg } from '@/features/common/qualityCheck/components/ProofLineSvg'
import {
  buildMixedProofText,
  buildMixedScriptMetrics,
  buildProofRun,
  getGlyphCharacter,
  mixedProofPresets,
} from '@/lib/qualityCheck/qualityProof'
import type { QualityScope } from '@/lib/qualityCheck/qualityLint'
import { useTranslation } from 'react-i18next'

interface MixedProofPanelProps {
  fontData: FontData | null
  scopedGlyphs: GlyphData[]
  scope: QualityScope
  proofText: string
  onProofTextChange: (value: string) => void
}

const proofSizes = [12, 16, 24, 40]

const formatRatio = (numerator: number | null, denominator: number | null) =>
  numerator === null || denominator === null || denominator <= 0
    ? null
    : Math.round((numerator / denominator) * 100)

export function MixedProofPanel({
  fontData,
  scopedGlyphs,
  scope,
  proofText,
  onProofTextChange,
}: MixedProofPanelProps) {
  const { t } = useTranslation()
  const [showHighlight, setShowHighlight] = useState(false)
  const isFocusedScope = scope !== 'font'
  const proofTextWithScope = useMemo(
    () =>
      isFocusedScope
        ? buildMixedProofText(scopedGlyphs.map(getGlyphCharacter), proofText)
        : proofText,
    [isFocusedScope, proofText, scopedGlyphs]
  )
  const proofRun = useMemo(
    () => buildProofRun(fontData, proofTextWithScope),
    [fontData, proofTextWithScope]
  )
  const metrics = useMemo(() => buildMixedScriptMetrics(fontData), [fontData])
  const selectedGlyphIdSet = useMemo(
    () =>
      isFocusedScope
        ? new Set(scopedGlyphs.map((glyph) => glyph.id))
        : undefined,
    [isFocusedScope, scopedGlyphs]
  )
  const highlightedGlyphIds =
    isFocusedScope && showHighlight ? selectedGlyphIdSet : undefined

  const capRatio = formatRatio(metrics.latinCapHeight, metrics.hanFaceHeight)
  const xRatio = formatRatio(metrics.latinXHeight, metrics.hanFaceHeight)
  const digitRatio = formatRatio(metrics.digitHeight, metrics.hanFaceHeight)

  return (
    <Stack gap={4}>
      <Text fontSize="sm" color="mutedForeground">
        {isFocusedScope
          ? t('qualityCheck.mixedProof.focusedDescription')
          : t('qualityCheck.mixedProof.description')}
      </Text>
      <HStack gap={3} wrap="wrap" justify="space-between">
        <HStack gap={2} wrap="wrap">
          {mixedProofPresets.map((preset) => (
            <Button
              key={preset}
              size="xs"
              variant={preset === proofText ? 'solid' : 'outline'}
              onClick={() => onProofTextChange(preset)}
            >
              {preset.slice(0, 8)}
            </Button>
          ))}
        </HStack>
        {isFocusedScope ? (
          <HStack gap={2} ml="auto">
            <Switch
              size="sm"
              aria-label={t('qualityCheck.highlightScopedGlyphs')}
              checked={showHighlight}
              onCheckedChange={(details) => setShowHighlight(details.checked)}
            />
            <Text fontSize="xs" color="mutedForeground" fontWeight="800">
              {t('qualityCheck.highlightScopedGlyphs')}
            </Text>
          </HStack>
        ) : null}
      </HStack>
      <Input
        value={proofText}
        onChange={(event) => onProofTextChange(event.target.value)}
      />
      <HStack gap={2} wrap="wrap">
        <Tag.Root size="sm">matched {proofRun.matchedCount}</Tag.Root>
        <Tag.Root size="sm">
          {t('qualityCheck.missing', { count: proofRun.missingCount })}
        </Tag.Root>
        <Tag.Root size="sm">
          {t('qualityCheck.capRatio', {
            ratio: capRatio === null ? 'N/A' : `${capRatio}%`,
          })}
        </Tag.Root>
        <Tag.Root size="sm">
          {t('qualityCheck.xRatio', {
            ratio: xRatio === null ? 'N/A' : `${xRatio}%`,
          })}
        </Tag.Root>
        <Tag.Root size="sm">
          {t('qualityCheck.digitRatio', {
            ratio: digitRatio === null ? 'N/A' : `${digitRatio}%`,
          })}
        </Tag.Root>
      </HStack>
      <Stack gap={3} bg="card" borderWidth={1} borderColor="border" p={4}>
        {proofSizes.map((fontSize) => (
          <Box key={fontSize} overflowX="auto">
            <Text fontFamily="mono" fontSize="xs" fontWeight="900" mb={1}>
              {fontSize}px
            </Text>
            <ProofLineSvg
              proofRun={proofRun}
              fontSize={fontSize}
              highlightGlyphIds={highlightedGlyphIds}
            />
          </Box>
        ))}
      </Stack>
    </Stack>
  )
}
