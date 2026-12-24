import { Button, Center, HStack } from '@chakra-ui/react'
import { NavArrowLeft, NavArrowRight } from 'iconoir-react'
import { useTranslation } from 'react-i18next'
import { getCharacterFont } from '@/design/typography'
import type { GlyphData } from '@/domain'
import {
  openGlyph,
  useAdjacentGlyphs,
  useEditedGlyphId,
} from '@/features/editor/windows/useAdjacentGlyphs'
import { getGlyphDisplayCharacter } from '@/lib/glyph/glyphOverview'
import { useStore } from '@/store'

const nameOf = (glyph: GlyphData | null | undefined) =>
  glyph ? getGlyphDisplayCharacter(glyph) || glyph.name : ''

function Step({
  glyph,
  direction,
  isCompact,
}: {
  glyph: GlyphData | null
  direction: 'previous' | 'next'
  isCompact: boolean
}) {
  const { t } = useTranslation()
  const name = nameOf(glyph)
  const label = t(`editor.${direction}Glyph`)
  const Icon = direction === 'previous' ? NavArrowLeft : NavArrowRight
  return (
    <Button
      variant="ghost"
      size="sm"
      h={isCompact ? 11 : 8}
      minW={isCompact ? 11 : 8}
      px={1}
      gap={0}
      flexDirection={direction === 'previous' ? 'row' : 'row-reverse'}
      color="mutedForeground"
      fontWeight={500}
      fontFamily={getCharacterFont(name)}
      aria-label={name ? `${label} ${name}` : label}
      title={name ? `${label} ${name}` : label}
      disabled={!glyph}
      onClick={() => glyph && openGlyph(glyph)}
    >
      <Icon width={18} height={18} aria-hidden="true" />
      {isCompact ? null : (
        <Center as="span" maxW="60px" display="block" truncate>
          {name}
        </Center>
      )}
    </Button>
  )
}

export function GlyphSteps({ isCompact = false }: { isCompact?: boolean }) {
  const glyphId = useEditedGlyphId()
  const name = useStore((state) =>
    nameOf(glyphId ? state.fontData?.glyphs[glyphId] : null)
  )
  const { previous, next } = useAdjacentGlyphs(glyphId)
  return (
    <HStack gap={0} minW={0}>
      <Step glyph={previous} direction="previous" isCompact={isCompact} />
      <Center
        as="span"
        display="block"
        px={1}
        minW={0}
        maxW={isCompact ? '72px' : '110px'}
        truncate
        textAlign="center"
        fontWeight={800}
        fontSize={Array.from(name).length > 1 ? 'xs' : 'lg'}
        lineHeight={1.3}
        fontFamily={getCharacterFont(name)}
        title={name}
        aria-current="true"
      >
        {name}
      </Center>
      <Step glyph={next} direction="next" isCompact={isCompact} />
    </HStack>
  )
}
