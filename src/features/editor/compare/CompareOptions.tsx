import { Box, Button, Flex, HStack, IconButton, Text } from '@chakra-ui/react'
import { NavArrowLeft, NavArrowRight } from 'iconoir-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getCharacterFont } from '@/design/typography'
import { CharacterField } from '@/features/editor/compare/CharacterField'
import {
  alignComparison,
  canStep,
  stepComparison,
  useCompareStore,
} from '@/features/editor/compare/compareStore'
import type { Comparison } from '@/features/editor/compare/useComparison'
import { useStore } from '@/store'

const CONTROL = {
  size: 'xs',
  h: { base: 11, lg: 8 },
  minW: { base: 11, lg: 8 },
  px: 2,
} as const

export function CompareOptions({
  editedGlyphId,
  comparison,
}: {
  editedGlyphId: string | null
  comparison: Comparison
}) {
  const { t } = useTranslation()
  const [missing, setMissing] = useState<string | null>(null)
  const isOpen = useCompareStore((state) => state.isOpen)
  const align = useCompareStore((state) => state.align)
  const hasMore = useCompareStore((state) => canStep(state, editedGlyphId))
  const glyphId = useCompareStore((state) => state.glyphId)
  const glyph = useStore((state) =>
    glyphId ? (state.fontData?.glyphs[glyphId] ?? null) : null
  )
  if (!isOpen || !editedGlyphId) return null

  const { isShown, isReady, isEmpty, isAligned, part } = comparison
  const wantsPart = align === 'part' && isShown
  const getMessage = () => {
    if (missing) return t('editor.compare.missing', { character: missing })
    if (glyph && !isShown) return t('editor.compare.same')
    if (!isReady) return null
    if (isEmpty) return t('editor.compare.empty')
    if (!wantsPart || isAligned) return null
    return part
      ? t('editor.compare.unclearPart', { part })
      : t('editor.compare.noPart')
  }
  const message = getMessage()

  return (
    <Box role="group" aria-label={t('editor.compare.title')}>
      <Flex align="center" gap={1.5}>
        <Box
          boxSize="12px"
          flexShrink={0}
          bg="#2F9E4480"
          border="1px solid #51CF66"
          title={t('editor.compare.title')}
          aria-hidden="true"
        />
        <HStack gap={0}>
          <IconButton
            {...CONTROL}
            variant="ghost"
            disabled={!hasMore}
            aria-label={t('editor.compare.previous')}
            title={t('editor.compare.previousHint')}
            onClick={() => stepComparison(-1)}
          >
            <NavArrowLeft width={18} height={18} aria-hidden="true" />
          </IconButton>
          <CharacterField glyph={glyph} onMissing={setMissing} />
          <IconButton
            {...CONTROL}
            variant="ghost"
            disabled={!hasMore}
            aria-label={t('editor.compare.next')}
            title={t('editor.compare.nextHint')}
            onClick={() => stepComparison(1)}
          >
            <NavArrowRight width={18} height={18} aria-hidden="true" />
          </IconButton>
        </HStack>
        {isShown ? (
          <HStack gap={1} role="group" aria-label={t('editor.compare.align')}>
            <Button
              {...CONTROL}
              variant={isAligned ? 'outline' : 'solid'}
              aria-pressed={!isAligned}
              title={t('editor.compare.alignWholeHint')}
              onClick={() => alignComparison('whole')}
            >
              {t('editor.compare.whole')}
            </Button>
            {part ? (
              <Button
                {...CONTROL}
                variant={isAligned ? 'solid' : 'outline'}
                gap={1}
                aria-label={t('editor.compare.alignPart', { part })}
                aria-pressed={isAligned}
                title={t('editor.compare.alignPartHint', { part })}
                onClick={() => alignComparison('part')}
              >
                {t('editor.compare.alignShort')}
                <Box
                  as="span"
                  fontSize="sm"
                  fontFamily={getCharacterFont(part, 'glyph')}
                >
                  {part}
                </Box>
              </Button>
            ) : null}
          </HStack>
        ) : null}
      </Flex>
      <Text fontSize="xs" lineHeight={1.4} role="status">
        {message}
      </Text>
    </Box>
  )
}
