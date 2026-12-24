import { Button, Flex, Text } from '@chakra-ui/react'
import { useTranslation } from 'react-i18next'
import { BAR_RADIUS, ROUND_CONTROLS } from '@/features/common/capsule'
import type { ToolId } from '@/features/editor/canvas/workspace/types'
import {
  ABOVE_TOOLBAR,
  TOOLBAR_CENTER,
} from '@/features/editor/windows/freeArea'
import { TOUCH_BAR } from '@/features/editor/windows/touchSizes'
import { keepNoteAbove } from '@/features/editor/masters/noteOffset'
import { openInColumn } from '@/features/editor/vertical/writingDirection'
import { WritingDirectionSwitch } from '@/features/editor/vertical/WritingDirectionSwitch'
import {
  findVerticalAlternate,
  isVerticalFormUnknown,
} from '@/lib/openTypeFeatures/verticalAlternates'
import { useStore } from '@/store'

interface ColumnStripProps {
  toolId: ToolId
  glyphId: string | null
  glyphIndex: number
  isInColumn: boolean
  hasSelection: boolean
}

export function ColumnStrip({
  toolId,
  glyphId,
  glyphIndex,
  isInColumn,
  hasSelection,
}: ColumnStripProps) {
  const { t } = useTranslation()
  const isTyping = toolId === 'text'
  // Other tools and selections have bars of their own here.
  const canTell =
    isInColumn && !hasSelection && (toolId === 'pointer' || toolId === 'hand')
  const alternate = useStore((state) =>
    canTell && glyphId ? findVerticalAlternate(state.fontData, glyphId) : null
  )
  const hasUnknownForm = useStore(
    ({ fontData, editorGlyphIds }) =>
      isInColumn &&
      (isTyping || canTell) &&
      editorGlyphIds.some((id) => isVerticalFormUnknown(fontData, id))
  )
  if (!isTyping && !alternate && !hasUnknownForm) return null

  return (
    <Flex
      ref={keepNoteAbove}
      // The bar is dark in both modes.
      className="dark"
      colorPalette="gray"
      position="absolute"
      left={TOOLBAR_CENTER}
      bottom={ABOVE_TOOLBAR}
      css={{ ...ROUND_CONTROLS, ...TOUCH_BAR }}
      transform="translateX(-50%)"
      w="max-content"
      maxW="calc(100% - 8px)"
      align="center"
      justify="center"
      wrap="wrap"
      columnGap={3}
      rowGap={1}
      px={2}
      py={1}
      borderRadius={BAR_RADIUS}
      bg="rgba(8, 11, 13, 0.9)"
      border="1px solid"
      borderColor="rgba(247, 235, 64, 0.58)"
      backdropFilter="blur(10px)"
      color="whiteAlpha.900"
    >
      {isTyping ? <WritingDirectionSwitch /> : null}
      {alternate ? (
        <>
          <Text fontSize="xs" role="status">
            {t('editor.verticalAlternate', { glyph: alternate })}
          </Text>
          <Button
            size="xs"
            h={7}
            onClick={() => openInColumn(glyphIndex, alternate)}
          >
            {t('editor.verticalAlternateOpen')}
          </Button>
        </>
      ) : null}
      {hasUnknownForm ? (
        <Text fontSize="xs" role="status" color="whiteAlpha.700">
          {t('editor.verticalFormUnknown')}
        </Text>
      ) : null}
    </Flex>
  )
}
