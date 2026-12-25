import { Box, Flex } from '@chakra-ui/react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { PartsContent } from '@/features/editor/leftPanel/components/PartsContent'
import { useSettledGlyphs } from '@/features/editor/leftPanel/hooks/useSettledGlyphs'
import { DOCK_HEIGHT } from '@/features/editor/windows/dockSize'
import { FinishedButton } from '@/features/common/unfinished/UnfinishedNotice'
import { useUnfinished } from '@/features/common/unfinished/unfinishedStore'
import { EDGE, WINDOW_TOP } from '@/features/editor/windows/freeArea'
import { useMissingParts } from '@/features/editor/windows/useMissingParts'
import { WindowFrame } from '@/features/editor/windows/WindowFrame'
import {
  hideParts,
  useWindowStore,
} from '@/features/editor/windows/windowStore'
import { getGlyphCharacter, isCjkCharacter } from '@/lib/glyph/glyphRelations'

export function PartsWindow() {
  const { t } = useTranslation()
  const { glyphMap, selectedGlyphId } = useSettledGlyphs()
  useMissingParts()
  const isShown = useWindowStore((state) => state.parts.isOpen)
  const glyphs = useMemo(() => Object.values(glyphMap), [glyphMap])
  const selectedGlyph = selectedGlyphId
    ? (glyphMap[selectedGlyphId] ?? null)
    : null
  const isUnfinished = useUnfinished().has(selectedGlyph?.id ?? '')
  const title = t(
    isCjkCharacter(getGlyphCharacter(selectedGlyph))
      ? 'editor.parts.title'
      : 'editor.parts.related'
  )

  return (
    <WindowFrame
      name="parts"
      label={title}
      title={title}
      side="left"
      isTall
      isShown={isShown}
      maxHeight={`max(200px, calc(100% - ${WINDOW_TOP + 2 * EDGE}px - var(${DOCK_HEIGHT}, 48px)))`}
      onClose={hideParts}
    >
      <Box px={4} pb={4} pt={1}>
        <PartsContent
          key={selectedGlyph?.id ?? 'none'}
          glyphMap={glyphMap}
          glyphs={glyphs}
          selectedGlyph={selectedGlyph}
          isShown={isShown}
        />
        {isUnfinished ? (
          <Flex mt={3} justify="flex-end">
            <FinishedButton glyphIds={[selectedGlyph!.id]} />
          </Flex>
        ) : null}
      </Box>
    </WindowFrame>
  )
}
