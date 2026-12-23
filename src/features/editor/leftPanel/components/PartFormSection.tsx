import { Button, chakra, HStack, Spinner, Text, VStack } from '@chakra-ui/react'
import { useMemo, useState } from 'react'
import { getCharacterFont } from '@/design/typography'
import { useTranslation } from 'react-i18next'
import type { GlyphData, PathData } from '@/domain'
import { PartBatchDialog } from '@/features/editor/leftPanel/components/PartBatchDialog'
import {
  usePartForms,
  type PartBatchSource,
  type PartSource,
} from '@/features/editor/leftPanel/hooks/usePartForms'
import { buildPathSvg } from '@/lib/glyph/glyphPreviewData'
import { useStore } from '@/store'

const THUMBNAIL_SIZE = 48

function SourceThumbnail({
  kept,
  source,
}: {
  kept: PathData[]
  source: PartSource
}) {
  const unitsPerEm = useStore((state) => state.fontData?.unitsPerEm ?? 1000)
  const keptPath = useMemo(() => buildPathSvg({ paths: kept }), [kept])
  const partPath = useMemo(() => buildPathSvg(source), [source])
  const ascender = unitsPerEm * 0.9
  return (
    <chakra.svg
      viewBox={`0 0 ${unitsPerEm} ${unitsPerEm * 1.05}`}
      width={`${THUMBNAIL_SIZE}px`}
      height={`${THUMBNAIL_SIZE}px`}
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
}

export function PartFormSection({
  component,
  glyph: shownGlyph,
}: PartFormSectionProps) {
  const { t } = useTranslation()
  // The panel may be an edit behind, which replacing a part would undo.
  const glyph =
    useStore((state) => state.fontData?.glyphs[shownGlyph.id]) ?? shownGlyph
  const part = usePartForms(glyph, component)
  const [batchSource, setBatchSource] = useState<PartBatchSource | null>(null)
  const glyphMap = useStore((state) => state.fontData?.glyphs)

  if (part.slots.length === 0 || !part.isEditable) {
    return null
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
      {part.forms.length > 1 || part.slots.length > 1 ? (
        <>
          <Text fontSize="sm" color="mutedForeground" fontFamily="mono">
            {t('editor.partForms')}
          </Text>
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
          {part.forms.length > 1 ? (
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
          ) : null}
        </>
      ) : null}

      <Text fontSize="sm" color="mutedForeground" fontFamily="mono">
        {t('editor.partSources')}
      </Text>
      {part.isSearching ? (
        <Spinner size="sm" color="primary" />
      ) : part.sources.length === 0 ? (
        <Text fontSize="xs" color="mutedForeground">
          {t('editor.partSourcesEmpty')}
        </Text>
      ) : (
        <HStack gap={1} flexWrap="wrap">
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
                borderColor={isSelected ? 'primary' : undefined}
                aria-pressed={isSelected}
                aria-label={name}
                title={name}
                onClick={() =>
                  part.selectSource(isSelected ? null : source.glyphId)
                }
              >
                <SourceThumbnail kept={part.kept} source={source} />
              </Button>
            )
          })}
        </HStack>
      )}
      {part.selectedSource ? (
        <HStack gap={2}>
          <Button size="xs" onClick={part.apply}>
            {t(
              part.removed.length > 0
                ? 'editor.partReplace'
                : 'editor.partInsert'
            )}
          </Button>
          <Text fontSize="xs" color="mutedForeground">
            {t('editor.partPreviewHint')}
          </Text>
        </HStack>
      ) : part.sources.length > 0 ? (
        <Text fontSize="xs" color="mutedForeground">
          {t('editor.partSourcesHint')}
        </Text>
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
