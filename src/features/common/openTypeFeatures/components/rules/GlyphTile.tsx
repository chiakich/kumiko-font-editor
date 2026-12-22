import { Box, chakra, Text } from '@chakra-ui/react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { GlyphSelector } from '@/lib/openTypeFeatures'
import { GlyphArtwork } from '@/features/common/glyphPreview/GlyphArtwork'
import { useOpenGlyphInEditor } from '@/features/common/navigation/useOpenInEditor'
import { GlyphPickerPopover } from '@/features/common/openTypeFeatures/components/GlyphPickerPopover'
import { useRuleContext } from '@/features/common/openTypeFeatures/components/rules/ruleContext'
import { selectorToText } from '@/features/common/openTypeFeatures/utils/ruleSelectorText'
import { getSampleGlyph } from '@/features/common/openTypeFeatures/utils/ruleList'

interface GlyphTileProps {
  value: GlyphSelector
  // What the glyph is to the rule, such as "replace with".
  label: string
  isDimmed?: boolean
  isMarked?: boolean
  // Without this the tile opens its glyph in the editor instead.
  onChange?: (next: GlyphSelector) => void
  onRemove?: () => void
  acceptsClasses?: boolean
  isCompact?: boolean
}

export function GlyphTile({
  value,
  label,
  isDimmed = false,
  isMarked = false,
  onChange,
  onRemove,
  acceptsClasses = false,
  isCompact = false,
}: GlyphTileProps) {
  const { t } = useTranslation()
  const { classById, focusGlyphId, fontData, state } = useRuleContext()
  const openGlyphInEditor = useOpenGlyphInEditor()
  const [isPickerOpen, setIsPickerOpen] = useState(false)

  const isEmpty = value.kind === 'glyph' && !value.glyph
  const glyphClass =
    value.kind === 'class' ? classById.get(value.classId) : undefined
  const sampleId =
    focusGlyphId && glyphClass?.glyphs.includes(focusGlyphId)
      ? focusGlyphId
      : getSampleGlyph(value, state, fontData)
  const glyph = sampleId ? fontData?.glyphs[sampleId] : undefined
  const name = isEmpty
    ? t('featureWorkspace.chooseGlyph')
    : selectorToText(value, state)
  const isMissing = !isEmpty && Boolean(fontData) && !glyph

  return (
    <>
      <chakra.button
        type="button"
        w={isCompact ? '36px' : '76px'}
        p={1}
        flexShrink={0}
        borderRadius="control"
        borderWidth="1px"
        borderStyle={isEmpty || isMissing ? 'dashed' : 'solid'}
        borderColor={
          isMarked
            ? 'primary'
            : isMissing
              ? 'orange.500'
              : isEmpty
                ? 'controlBorder'
                : 'transparent'
        }
        opacity={isDimmed ? 0.5 : 1}
        cursor={onChange || glyph ? 'pointer' : 'default'}
        disabled={!onChange && !glyph}
        _hover={{ bg: 'background', opacity: 1 }}
        title={isMissing ? t('featureWorkspace.missingGlyph') : name}
        aria-label={`${label}：${name}`}
        onClick={() =>
          onChange
            ? setIsPickerOpen(true)
            : sampleId && openGlyphInEditor(sampleId)
        }
      >
        <Box h="60px" position="relative">
          {glyph && fontData ? (
            <GlyphArtwork glyph={glyph} glyphMap={fontData.glyphs} />
          ) : (
            <Text
              fontSize="2xl"
              lineHeight="60px"
              color={isMissing ? 'orange.500' : 'mutedForeground'}
            >
              {isEmpty ? '＋' : '?'}
            </Text>
          )}
          {glyphClass ? (
            <Text
              position="absolute"
              top={0}
              right={0}
              px={1}
              fontSize="2xs"
              fontFamily="mono"
              bg="muted"
              borderRadius="sm"
            >
              {glyphClass.glyphs.length}
            </Text>
          ) : null}
        </Box>
        <Text
          fontSize="xs"
          fontFamily="mono"
          color={isMissing ? 'orange.500' : 'mutedForeground'}
          lineClamp={1}
          wordBreak="break-all"
        >
          {isCompact ? '\u00a0' : name}
        </Text>
      </chakra.button>
      {onChange && fontData && isPickerOpen ? (
        <GlyphPickerPopover
          fontData={fontData}
          isOpen
          title={label}
          initialQuery={value.kind === 'glyph' ? value.glyph : ''}
          glyphClasses={acceptsClasses ? state.glyphClasses : undefined}
          onClose={() => setIsPickerOpen(false)}
          onPick={(picked) => onChange({ kind: 'glyph', glyph: picked })}
          onPickClass={(classId) => onChange({ kind: 'class', classId })}
          onOpenInEditor={glyph ? () => openGlyphInEditor(glyph.id) : undefined}
          onRemove={onRemove}
        />
      ) : null}
    </>
  )
}
