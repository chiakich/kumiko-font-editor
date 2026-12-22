import {
  Badge,
  Box,
  Button,
  HStack,
  Input,
  Spinner,
  Stack,
  Text,
} from '@chakra-ui/react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  groupByFeature,
  isVerticalFeature,
  type OpenTypeFeaturesState,
} from '@/lib/openTypeFeatures'
import type { FontData } from '@/domain'
import { getMasterKerningPairs } from '@/lib/kerning/resolveKerning'
import { useStore } from '@/store'
import { ShapedRunSvg } from '@/features/common/openTypeFeatures/components/ShapedRunSvg'
import type { useShapingPreview } from '@/features/common/openTypeFeatures/hooks/useShapingPreview'
import { useShapingTrace } from '@/features/common/openTypeFeatures/hooks/useShapingTrace'
import { findRulesForTraceStep } from '@/features/common/openTypeFeatures/utils/traceRuleLookup'
import { Checkbox } from '@/components/ui/checkbox'
import { NativeSelect } from '@/components/ui/native-select'
import { getFeatureName } from '@/features/common/openTypeFeatures/utils/featureName'
import { buildFeatureSample } from '@/features/common/openTypeFeatures/utils/featureSpecimen'
import {
  SidePanelCard,
  WorkspaceCenter,
  WorkspaceSidePanel,
} from '@/features/featureWorkspace/WorkspaceFrame'
import { useOpenGlyphInEditor } from '@/features/common/navigation/useOpenInEditor'

interface WorkspacePreviewHomeProps {
  preview: ReturnType<typeof useShapingPreview>
  state: OpenTypeFeaturesState
  fontData: FontData
  onOpenFeature: (featureId: string) => void
  onShowSidePanel: () => void
}

const AFTER_SIZE = 96
const BEFORE_SIZE = 56

export function WorkspacePreviewHome({
  preview,
  state,
  fontData,
  onOpenFeature,
  onShowSidePanel,
}: WorkspacePreviewHomeProps) {
  const { t } = useTranslation()
  const openGlyphInEditor = useOpenGlyphInEditor()
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null)
  const isVertical = preview.direction === 'ttb'
  const hasText = preview.text.trim().length > 0
  const activeMasterId = useStore((store) => store.activeMasterId)
  // Same gate as the kern chip (useShapingPreview).
  const hasProjectKerning =
    getMasterKerningPairs(fontData, activeMasterId).length > 0
  const hasProjectVerticalKerning =
    getMasterKerningPairs(fontData, activeMasterId, 'vertical').length > 0
  const afterGlyphs = useMemo(
    () => preview.after?.glyphs ?? [],
    [preview.after]
  )
  const selectedGlyph =
    selectedIndex !== null ? (afterGlyphs[selectedIndex] ?? null) : null

  const trace = useShapingTrace(preview.traceInputs, selectedGlyph !== null)
  const selectedSteps = useMemo(() => {
    if (!trace.steps || !selectedGlyph) {
      return []
    }
    return trace.steps.filter((step) =>
      step.clusters.includes(selectedGlyph.cluster)
    )
  }, [trace.steps, selectedGlyph])

  // Highlight every glyph the features changed, so there is something to
  // click before reading anything.
  const changedIndices = useMemo(() => {
    const beforeGlyphs = preview.before?.glyphs ?? []
    const changed = new Set<number>()
    afterGlyphs.forEach((glyph, index) => {
      const counterpart = beforeGlyphs[index]
      if (
        !counterpart ||
        counterpart.glyphId !== glyph.glyphId ||
        counterpart.xAdvance !== glyph.xAdvance ||
        counterpart.xOffset !== glyph.xOffset ||
        counterpart.yOffset !== glyph.yOffset
      ) {
        changed.add(index)
      }
    })
    return changed
  }, [afterGlyphs, preview.before])

  // Vertical writing needs a .vert-shaped answer for every glyph; name the
  // ones the font cannot answer for yet.
  const missingVerticalForms = useMemo(() => {
    if (!isVertical) {
      return []
    }
    const names = new Set<string>()
    for (const glyph of afterGlyphs) {
      const name = glyph.glyphName
      if (
        name &&
        !name.includes('.') &&
        !fontData.glyphs[`${name}.vert`] &&
        fontData.glyphs[name]?.unicodes?.length
      ) {
        names.add(name)
      }
    }
    return [...names].slice(0, 8)
  }, [afterGlyphs, fontData, isVertical])

  const samples = useMemo(
    () =>
      hasText
        ? []
        : groupByFeature(preview.toggles, (toggle) => toggle.tag)
            .flatMap((entry) => entry.items)
            .map(({ tag, defaultOn }) => ({
              tag,
              defaultOn,
              text: buildFeatureSample(fontData, state, tag).text,
            }))
            .filter((sample) => sample.text),
    [fontData, hasText, preview.toggles, state]
  )
  const startWithSample = (sample: (typeof samples)[number]) => {
    preview.setText(sample.text)
    preview.setDirection(isVerticalFeature(sample.tag) ? 'ttb' : 'ltr')
    if (!preview.isFeatureEnabled(sample.tag)) {
      preview.toggleFeature(sample.tag)
    }
  }

  return (
    <>
      <WorkspaceCenter title={t('featureWorkspace.tryOut')}>
        <Input
          size="lg"
          flexShrink={0}
          fontFamily="glyph"
          value={preview.text}
          placeholder={t('projectControl.shapingPreviewPlaceholder')}
          aria-label={t('featureWorkspace.comparisonText')}
          onChange={(event) => {
            setSelectedIndex(null)
            preview.setText(event.target.value)
          }}
        />
        {!hasText ? (
          <Stack
            flex={1}
            align="center"
            justify="center"
            color="mutedForeground"
            gap={2}
          >
            <Text fontSize="sm">{t('featureWorkspace.homeEmpty')}</Text>
            <Text fontSize="xs">{t('featureWorkspace.homeEmptyHint')}</Text>
            {samples.length > 0 ? (
              <>
                <Text fontSize="xs" mt={4}>
                  {t('featureWorkspace.trySample')}
                </Text>
                <HStack gap={1} wrap="wrap" justify="center" maxW="560px">
                  {samples.map((sample) => (
                    <Button
                      key={sample.tag}
                      size="xs"
                      variant="outline"
                      onClick={() => startWithSample(sample)}
                    >
                      {getFeatureName(t, sample.tag)}
                    </Button>
                  ))}
                </HStack>
              </>
            ) : null}
          </Stack>
        ) : preview.fontStatus.state === 'error' ? (
          <Text fontSize="xs" color="red.600" fontFamily="mono">
            {t('projectControl.shapingCompileFailed')}:{' '}
            {preview.fontStatus.message}
          </Text>
        ) : (
          <HStack
            flex={1}
            gap={10}
            align={isVertical ? 'flex-start' : 'center'}
            justify="center"
            flexDirection={isVertical ? 'row' : 'column'}
            overflow="auto"
          >
            <Stack gap={1.5} align={isVertical ? 'center' : 'flex-start'}>
              <Text
                fontSize="10px"
                fontFamily="mono"
                color="mutedForeground"
                letterSpacing="0.08em"
              >
                {t('projectControl.shapingBefore')}
              </Text>
              <Box opacity={0.4}>
                {preview.before ? (
                  <ShapedRunSvg
                    glyphs={preview.before.glyphs}
                    unitsPerEm={preview.before.unitsPerEm}
                    size={BEFORE_SIZE}
                    direction={preview.direction}
                  />
                ) : null}
              </Box>
            </Stack>
            <Stack gap={1.5} align={isVertical ? 'center' : 'flex-start'}>
              <Text
                fontSize="10px"
                fontFamily="mono"
                color="mutedForeground"
                letterSpacing="0.08em"
              >
                {t('projectControl.shapingAfter')} ·{' '}
                {t('featureWorkspace.clickGlyphHint')}
              </Text>
              {preview.after ? (
                <ShapedRunSvg
                  glyphs={preview.after.glyphs}
                  unitsPerEm={preview.after.unitsPerEm}
                  size={AFTER_SIZE}
                  direction={preview.direction}
                  selectedIndex={selectedIndex}
                  highlightIndices={changedIndices}
                  onSelectGlyph={(index) => {
                    setSelectedIndex(selectedIndex === index ? null : index)
                    if (selectedIndex !== index) {
                      onShowSidePanel()
                    }
                  }}
                />
              ) : preview.fontStatus.state === 'compiling' ? (
                <HStack gap={2} color="mutedForeground">
                  <Spinner size="xs" />
                  <Text fontSize="xs">
                    {t('projectControl.shapingCompiling')}
                  </Text>
                </HStack>
              ) : null}
            </Stack>
          </HStack>
        )}
        {preview.unknownGlyphTokens.length > 0 ? (
          <Text fontSize="xs" color="orange.500" fontFamily="mono">
            {t('projectControl.shapingUnknownGlyphs', {
              names: preview.unknownGlyphTokens.join(', '),
            })}
          </Text>
        ) : null}
        {isVertical && hasText && hasProjectVerticalKerning ? (
          // HarfBuzz does not enable vkrn on its own, even in vertical text.
          <Text fontSize="xs" color="mutedForeground">
            {t('featureWorkspace.kernVerticalChipHint')}
          </Text>
        ) : isVertical && hasText && hasProjectKerning ? (
          <Text fontSize="xs" color="mutedForeground">
            {t('featureWorkspace.kernVerticalHint')}
          </Text>
        ) : null}
      </WorkspaceCenter>

      <WorkspaceSidePanel>
        {selectedGlyph ? (
          <SidePanelCard isPrimary title={t('featureWorkspace.traceTitle')}>
            <HStack gap={2.5}>
              <Box
                borderWidth="1px"
                borderColor="controlBorder"
                borderRadius="md"
                p={1.5}
              >
                <ShapedRunSvg
                  glyphs={[{ ...selectedGlyph, xOffset: 0, yOffset: 0 }]}
                  unitsPerEm={preview.after?.unitsPerEm ?? 1000}
                  size={34}
                />
              </Box>
              <Text fontSize="sm" fontFamily="mono">
                {selectedGlyph.glyphName ?? selectedGlyph.glyphId}
              </Text>
            </HStack>

            {trace.isTracing ? (
              <HStack gap={2} color="mutedForeground">
                <Spinner size="xs" />
                <Text fontSize="xs">{t('featureWorkspace.tracing')}</Text>
              </HStack>
            ) : selectedSteps.length === 0 ? (
              <Text fontSize="xs" color="mutedForeground">
                {t('featureWorkspace.traceEmpty')}
              </Text>
            ) : (
              selectedSteps.map((step, index) => {
                const match = findRulesForTraceStep(state, step)[0] ?? null
                return (
                  <Stack
                    key={`${step.phase}-${step.lookupIndex}-${index}`}
                    gap={1.5}
                    borderWidth="1px"
                    borderColor="controlBorder"
                    borderRadius="md"
                    bg="card"
                    p={2.5}
                  >
                    <HStack gap={2}>
                      <Text
                        fontSize="xs"
                        fontWeight={700}
                        fontFamily="mono"
                        color="yellow.500"
                      >
                        {index + 1} · {getFeatureName(t, step.featureTag)}
                      </Text>
                      <Badge size="sm" variant="outline" fontFamily="mono">
                        {step.phase}
                      </Badge>
                    </HStack>
                    <Text fontSize="11px" fontFamily="mono" lineClamp={2}>
                      {step.positional
                        ? step.beforeNames.join(' ')
                        : `${step.beforeNames.join(' ')} → ${step.afterNames.join(' ')}`}
                    </Text>
                    <HStack gap={3}>
                      {match ? (
                        <Button
                          size="2xs"
                          variant="plain"
                          color="yellow.500"
                          onClick={() => onOpenFeature(match.featureId)}
                        >
                          {t('featureWorkspace.editRule')}
                        </Button>
                      ) : null}
                      {selectedGlyph.glyphName &&
                      fontData.glyphs[selectedGlyph.glyphName] ? (
                        <Button
                          size="2xs"
                          variant="plain"
                          color="mutedForeground"
                          onClick={() =>
                            openGlyphInEditor(selectedGlyph.glyphName!)
                          }
                        >
                          {t('featureWorkspace.openGlyph')}
                        </Button>
                      ) : null}
                    </HStack>
                  </Stack>
                )
              })
            )}

            {missingVerticalForms.length > 0 ? (
              <Stack
                gap={1}
                borderWidth="1px"
                borderColor="controlBorder"
                borderRadius="md"
                p={2.5}
                color="mutedForeground"
              >
                <Text fontSize="xs" fontWeight={700} color="foreground">
                  {t('featureWorkspace.missingVertTitle')}
                </Text>
                <Text fontSize="11px" fontFamily="mono" lineClamp={2}>
                  {missingVerticalForms.join(' · ')}
                </Text>
              </Stack>
            ) : null}
          </SidePanelCard>
        ) : null}
        <SidePanelCard
          isPrimary={!selectedGlyph}
          title={t('featureWorkspace.previewOptions')}
        >
          <HStack
            gap={1}
            role="group"
            aria-label={t('featureWorkspace.writingDirection')}
          >
            {(['ltr', 'ttb'] as const).map((direction) => (
              <Button
                key={direction}
                flex={1}
                size="sm"
                variant={preview.direction === direction ? 'solid' : 'outline'}
                aria-pressed={preview.direction === direction}
                onClick={() => preview.setDirection(direction)}
              >
                {t(
                  direction === 'ltr'
                    ? 'projectControl.shapingHorizontal'
                    : 'projectControl.shapingVertical'
                )}
              </Button>
            ))}
          </HStack>
          {preview.languageOptions.length > 0 ? (
            <NativeSelect
              size="sm"
              fieldProps={{
                'aria-label': t('featureWorkspace.languageSelect'),
                value: preview.languageOptionId ?? '',
                onChange: (event) =>
                  preview.setLanguageOptionId(event.target.value || null),
              }}
            >
              <option value="">{t('featureWorkspace.languageAuto')}</option>
              {preview.languageOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </NativeSelect>
          ) : null}
          <Text fontSize="xs" color="mutedForeground">
            {t('featureWorkspace.previewOptionsHint')}
          </Text>
          {groupByFeature(preview.toggles, (toggle) => toggle.tag).map(
            ({ group, items }) => (
              <Stack key={group} gap={2}>
                <Text fontSize="xs" color="mutedForeground">
                  {t(`featureNames.groups.${group}`)}
                </Text>
                {items.map(({ tag }) => (
                  <Checkbox
                    key={tag}
                    size="sm"
                    checked={preview.isFeatureEnabled(tag)}
                    onCheckedChange={() => preview.toggleFeature(tag)}
                  >
                    {getFeatureName(t, tag)}{' '}
                    <Text
                      as="span"
                      fontFamily="mono"
                      fontSize="xs"
                      color="mutedForeground"
                    >
                      {tag}
                    </Text>
                  </Checkbox>
                ))}
              </Stack>
            )
          )}
        </SidePanelCard>
      </WorkspaceSidePanel>
    </>
  )
}
