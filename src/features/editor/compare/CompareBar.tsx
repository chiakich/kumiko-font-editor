import { Box, Button, Flex, HStack, IconButton, Text } from '@chakra-ui/react'
import { NavArrowLeft, NavArrowRight, Xmark } from 'iconoir-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getCharacterFont } from '@/design/typography'
import { CharacterField } from '@/features/editor/compare/CharacterField'
import {
  alignComparison,
  canStep,
  closeComparison,
  stepComparison,
  useCompareStore,
} from '@/features/editor/compare/compareStore'
import type { Comparison } from '@/features/editor/compare/useComparison'
import { TOP_BARS_HEIGHT } from '@/features/editor/locks/LockBar'
import { useStore } from '@/store'

const CONTROL = {
  size: 'xs',
  h: 8,
  minW: 8,
  px: 1.5,
} as const

export function CompareBar({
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
    <Box
      // The bar is dark in both modes.
      className="dark"
      colorPalette="gray"
      role="group"
      aria-label={t('editor.compare.title')}
      position="absolute"
      left={{ base: 2, md: 4 }}
      // Between the buttons on top and the em box, where little is drawn.
      top={{
        base: `max(132px, calc(62px + var(${TOP_BARS_HEIGHT}, 0px)))`,
        md: '54px',
      }}
      maxW="calc(100% - 16px)"
      px={2}
      py={0.5}
      borderRadius="sm"
      bg="rgba(8, 11, 13, 0.9)"
      border="1px solid"
      borderColor="rgba(247, 235, 64, 0.58)"
      color="whiteAlpha.900"
      backdropFilter="blur(10px)"
    >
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
            color="whiteAlpha.900"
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
            color="whiteAlpha.900"
            disabled={!hasMore}
            aria-label={t('editor.compare.next')}
            title={t('editor.compare.nextHint')}
            onClick={() => stepComparison(1)}
          >
            <NavArrowRight width={18} height={18} aria-hidden="true" />
          </IconButton>
        </HStack>
        {isShown ? (
          <HStack gap={0.5} role="group" aria-label={t('editor.compare.align')}>
            <Button
              {...CONTROL}
              variant={isAligned ? 'ghost' : 'solid'}
              color={isAligned ? 'whiteAlpha.900' : undefined}
              aria-pressed={!isAligned}
              title={t('editor.compare.alignWholeHint')}
              onClick={() => alignComparison('whole')}
            >
              {t('editor.compare.whole')}
            </Button>
            {part ? (
              <Button
                {...CONTROL}
                variant={isAligned ? 'solid' : 'ghost'}
                color={isAligned ? undefined : 'whiteAlpha.900'}
                fontFamily={getCharacterFont(part, 'glyph')}
                aria-label={t('editor.compare.alignPart', { part })}
                aria-pressed={isAligned}
                title={t('editor.compare.alignPartHint', { part })}
                onClick={() => alignComparison('part')}
              >
                {part}
              </Button>
            ) : null}
          </HStack>
        ) : null}
        <IconButton
          {...CONTROL}
          variant="ghost"
          color="whiteAlpha.900"
          aria-label={t('editor.compare.close')}
          title={t('editor.compare.close')}
          onClick={closeComparison}
        >
          <Xmark width={16} height={16} aria-hidden="true" />
        </IconButton>
      </Flex>
      <Text fontSize="xs" lineHeight={1.4} role="status" maxW="280px">
        {message}
      </Text>
    </Box>
  )
}
