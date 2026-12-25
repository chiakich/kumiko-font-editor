import {
  Button,
  chakra,
  Grid,
  HStack,
  Spinner,
  Text,
  VStack,
} from '@chakra-ui/react'
import { Check } from 'iconoir-react'
import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { getCharacterFont } from '@/design/typography'
import { useTranslation } from 'react-i18next'
import type { GlyphData, PathData } from '@/domain'
import {
  FitPartsNotes,
  FitPartsSwitch,
} from '@/features/editor/leftPanel/components/FitPartsSwitch'
import { PartBatchDialog } from '@/features/editor/leftPanel/components/PartBatchDialog'
import {
  usePartForms,
  type PartBatchSource,
} from '@/features/editor/leftPanel/hooks/usePartForms'
import type { PartSource } from '@/features/editor/leftPanel/utils/partGlyphs'
import { useWindowStore } from '@/features/editor/windows/windowStore'
import type { PartSlot } from '@/lib/components/radicalForms'
import { buildPathSvg } from '@/lib/glyph/glyphPreviewData'
import { useStore } from '@/store'

const NONE: readonly PartSlot[] = []

function SourceThumbnail({
  kept,
  source,
  isFitting,
}: {
  kept: PathData[]
  source: PartSource
  isFitting: boolean
}) {
  const unitsPerEm = useStore((state) => state.fontData?.unitsPerEm ?? 1000)
  // In an empty character the part looks the same from everywhere, and as good
  // as the same when it is fitted.
  const isAlone = isFitting || kept.length === 0
  const keptPath = useMemo(
    () => buildPathSvg({ paths: isAlone ? source.whole : kept }),
    [isAlone, kept, source]
  )
  const partPath = useMemo(
    () => buildPathSvg({ paths: isAlone ? source.cut : source.paths }),
    [isAlone, source]
  )
  const ascender = unitsPerEm * 0.9
  return (
    <chakra.svg
      viewBox={`0 0 ${unitsPerEm} ${unitsPerEm * 1.05}`}
      width="100%"
      height="auto"
      aria-hidden
    >
      <g transform={`matrix(1 0 0 -1 0 ${ascender})`} fill="currentColor">
        <path d={keptPath} fillOpacity={0.35} />
        <path d={partPath} />
      </g>
    </chakra.svg>
  )
}

interface PartFormSectionProps {
  component: string | null
  glyph: GlyphData
  missing?: readonly PartSlot[]
  // The part that comes after this one.
  next?: string | null
  // Told what else there is when nothing has the whole part.
  onSmaller?: (forms: string[]) => void
  onSearch?: (isSearching: boolean) => void
}

export function PartFormSection({
  component,
  glyph: shownGlyph,
  missing = NONE,
  next = null,
  onSmaller,
  onSearch,
}: PartFormSectionProps) {
  const { t } = useTranslation()
  const closesByItself = useWindowStore((state) => !state.parts.isByHand)
  // The window may be an edit behind, which replacing a part would undo.
  const glyph =
    useStore((state) => state.fontData?.glyphs[shownGlyph.id]) ?? shownGlyph
  const part = usePartForms(glyph, component, missing)
  const { isMissing, isSearching, smaller } = part
  useLayoutEffect(() => {
    onSearch?.(isSearching)
    return () => onSearch?.(false)
  }, [isSearching, onSearch])
  useEffect(() => {
    if (isMissing && smaller.length > 0) onSmaller?.(smaller)
  }, [isMissing, onSmaller, smaller])
  const [batchSource, setBatchSource] = useState<PartBatchSource | null>(null)
  const glyphMap = useStore((state) => state.fontData?.glyphs)

  if (part.slots.length === 0) return null
  if (!part.isEditable) {
    return (
      <Text fontSize="xs" color="mutedForeground">
        {t('editor.windows.isInterpolated')}
      </Text>
    )
  }
  if (!part.isSeparable) {
    return (
      <Text fontSize="xs" color="mutedForeground">
        {t('editor.partNotSeparable')}
      </Text>
    )
  }

  return (
    <VStack align="stretch" gap={2}>
      {part.slots.length > 1 ? (
        <HStack gap={1} flexWrap="wrap">
          {part.slots.map((_, index) => (
            <Button
              key={index}
              size="xs"
              variant={index === part.slotIndex ? 'solid' : 'outline'}
              aria-pressed={index === part.slotIndex}
              onClick={() => part.selectSlot(index)}
            >
              {t('editor.partOccurrence', { index: index + 1 })}
            </Button>
          ))}
        </HStack>
      ) : null}
      {isSearching ? (
        <Spinner size="sm" color="primary" alignSelf="center" />
      ) : part.sources.length === 0 ? (
        <Text fontSize="xs" color="mutedForeground">
          {!part.isMissing
            ? t('editor.partSourcesEmpty')
            : part.smaller.length === 0
              ? t('editor.parts.noSource', { part: part.form })
              : t('editor.parts.noWholeSource', {
                  part: part.form,
                  smaller: part.smaller
                    .map((form) => t('editor.parts.quoted', { part: form }))
                    .join(''),
                })}
        </Text>
      ) : (
        <>
          <Text fontSize="xs" color="mutedForeground">
            {t(
              part.isFar && part.fitted?.isPlain !== false
                ? 'editor.parts.pickFarSource'
                : 'editor.parts.pickSource',
              { part: part.form }
            )}
          </Text>
          <Grid
            // One row on a phone, so that the button below stays in sight.
            templateColumns={{ lg: 'repeat(4, minmax(0, 1fr))' }}
            autoFlow={{ base: 'column', lg: 'row' }}
            autoColumns={{ base: '72px', lg: 'auto' }}
            overflowX={{ base: 'auto', lg: 'visible' }}
            gap={1.5}
            role="group"
            aria-label={t('editor.partSources')}
          >
            {part.sources.map((source) => {
              const isSelected = source === part.selectedSource
              const name = glyphMap?.[source.glyphId]?.name ?? source.glyphId
              return (
                <Button
                  key={source.glyphId}
                  variant="outline"
                  h="auto"
                  minW={0}
                  p={0.5}
                  bg={isSelected ? 'primary' : 'muted'}
                  color={isSelected ? 'primaryForeground' : 'foreground'}
                  borderColor={isSelected ? 'foreground' : 'transparent'}
                  aria-pressed={isSelected}
                  aria-label={name}
                  title={name}
                  onClick={() =>
                    part.selectSource(isSelected ? null : source.glyphId)
                  }
                >
                  <SourceThumbnail
                    kept={part.kept}
                    source={source}
                    isFitting={part.fitted !== null}
                  />
                </Button>
              )
            })}
          </Grid>
          {part.isPutIn ? (
            <FitPartsNotes
              isPlain={!part.isFar && Boolean(part.fitted?.isPlain)}
              others={part.fitted?.others}
            />
          ) : null}
          <VStack
            align="stretch"
            gap={2}
            // In sight below a list that is longer than the window.
            position="sticky"
            bottom={0}
            zIndex={1}
            bg="card"
            pb={2}
            mb={-2}
          >
            {part.isPutIn ? <FitPartsSwitch /> : null}
            <Button
              size="md"
              h={{ base: 11, lg: 9 }}
              flexShrink={0}
              bg="foreground"
              color="background"
              _hover={{ bg: 'foreground', color: 'background', opacity: 0.88 }}
              _active={{ bg: 'foreground', color: 'background' }}
              disabled={!part.selectedSource}
              onClick={part.apply}
            >
              <Check width={16} height={16} aria-hidden="true" />
              {t(
                part.removed.length > 0
                  ? 'editor.partReplace'
                  : 'editor.partInsert'
              )}
            </Button>
          </VStack>
          {part.selectedSource && part.removed.length > 0 ? (
            <Text fontSize="xs" color="mutedForeground">
              {t('editor.partPreviewHint')}
            </Text>
          ) : part.keepsStrokes ? (
            <Text fontSize="xs" color="mutedForeground">
              {t('editor.parts.keepsStrokes')}
            </Text>
          ) : next ? (
            <Text fontSize="xs" color="mutedForeground">
              {t('editor.parts.thenNext', { part: next })}
            </Text>
          ) : closesByItself && part.isMissing ? (
            <Text fontSize="xs" color="mutedForeground">
              {t('editor.parts.thenDone')}
            </Text>
          ) : null}
        </>
      )}
      {part.forms.length > 1 ? (
        <>
          <Text fontSize="xs" color="mutedForeground">
            {t('editor.partForms')}
          </Text>
          <HStack gap={2} flexWrap="wrap">
            {part.forms.map(({ form, isAvailable, isSuggested }) => (
              <Button
                key={form}
                size="sm"
                fontFamily={getCharacterFont(form, 'glyph')}
                variant={form === part.form ? 'solid' : 'outline'}
                aria-pressed={form === part.form}
                disabled={!isAvailable}
                title={
                  isAvailable ? undefined : t('editor.partFormUnavailable')
                }
                onClick={() => part.selectForm(form)}
              >
                {form}
                {isSuggested ? (
                  <Text as="span" fontSize="2xs">
                    {t('editor.partFormSuggested')}
                  </Text>
                ) : null}
              </Button>
            ))}
          </HStack>
        </>
      ) : null}
      {part.batchSource ? (
        <Button
          size="xs"
          variant="outline"
          alignSelf="flex-start"
          onClick={() => setBatchSource(part.batchSource)}
        >
          {t('partBatch.open')}
        </Button>
      ) : null}
      {batchSource ? (
        <PartBatchDialog
          source={batchSource}
          onClose={() => setBatchSource(null)}
        />
      ) : null}
    </VStack>
  )
}
