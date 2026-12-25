import { Box, HStack, Stack, Text } from '@chakra-ui/react'
import { getCharacterFont } from '@/design/typography'
import type { GlyphData, KumikoColor } from '@/domain'
import { GlyphColorLabelPicker } from '@/features/common/glyphInspector/components/GlyphColorLabelPicker'
import { ReviewNotice } from '@/features/common/glyphInspector/components/ReviewNotice'
import { UnfinishedNotice } from '@/features/common/unfinished/UnfinishedNotice'
import { useUnfinished } from '@/features/common/unfinished/unfinishedStore'
import { ReadOnlyNote } from '@/features/editor/windows/ReadOnlyNote'
import { useMissingMaster } from '@/features/editor/windows/useMissingMaster'
import { GlyphArtwork } from '@/features/common/glyphPreview/GlyphArtwork'
import { UndrawnNote } from '@/features/editor/windows/UndrawnNote'
import { getGlyphDisplayCharacter } from '@/lib/glyph/glyphOverview'
import { getPrimaryGlyphUnicode } from '@/lib/glyph/glyphUnicode'
import { useStore } from '@/store'

export function GlyphHeader({
  glyph,
  onColorChange,
}: {
  glyph: GlyphData
  onColorChange: (color: KumikoColor | null) => void
}) {
  const glyphMap = useStore((state) => state.fontData?.glyphs)
  const isListed = useUnfinished().has(glyph.id)
  const isMissingHere = useMissingMaster(glyph) !== null
  const character = getGlyphDisplayCharacter(glyph) ?? ''
  const isVisible = character !== '' && !/^[\p{Z}\p{C}]$/u.test(character)
  const title = isVisible ? character : glyph.name
  const unicode = getPrimaryGlyphUnicode(glyph)
  const details = [
    unicode ? `U+${unicode}` : null,
    glyph.name === title ? null : glyph.name,
  ].filter(Boolean)
  return (
    <Stack gap={2.5}>
      <HStack gap={3}>
        <Box
          boxSize="52px"
          flexShrink={0}
          p={1}
          borderRadius="md"
          bg="muted"
          fontSize="3xl"
          aria-hidden="true"
        >
          {glyphMap ? <GlyphArtwork glyph={glyph} glyphMap={glyphMap} /> : null}
        </Box>
        <Box minW={0} flex="1">
          <Text
            fontSize={Array.from(title).length > 2 ? 'sm' : 'xl'}
            fontWeight={800}
            lineHeight={1.2}
            fontFamily={getCharacterFont(title)}
            lineClamp={2}
            overflowWrap="anywhere"
          >
            {title}
          </Text>
          <Text
            fontSize="xs"
            color="mutedForeground"
            fontFamily="mono"
            overflowWrap="anywhere"
          >
            {details.join(' · ')}
          </Text>
        </Box>
      </HStack>
      <ReviewNotice glyphIds={[glyph.id]} />
      <UnfinishedNotice glyphIds={[glyph.id]} />
      {isMissingHere && !isListed ? <ReadOnlyNote glyph={glyph} /> : null}
      {glyphMap ? <UndrawnNote glyph={glyph} glyphMap={glyphMap} /> : null}
      <GlyphColorLabelPicker value={glyph.color} onChange={onColorChange} />
    </Stack>
  )
}
