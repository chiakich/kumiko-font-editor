import { Box } from '@chakra-ui/react'
import { useDeferredValue, useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { GlyphData } from '@/domain'
import { useStore } from '@/store'
import { LeftPanelContent } from '@/features/editor/leftPanel/components/LeftPanelContent'

const EMPTY_GLYPH_MAP: Record<string, GlyphData> = {}

export function LeftPanel() {
  // The canvas shows an edit first; this panel follows when there is time.
  const { glyphMap, selectedGlyphId } = useDeferredValue(
    useStore(
      useShallow((state) => ({
        glyphMap: state.fontData?.glyphs ?? EMPTY_GLYPH_MAP,
        selectedGlyphId: state.selectedGlyphId,
      }))
    )
  )

  const glyphs = useMemo(() => Object.values(glyphMap), [glyphMap])
  const selectedGlyph = selectedGlyphId
    ? (glyphMap[selectedGlyphId] ?? null)
    : null

  return (
    <Box
      p={4}
      h="100%"
      display="flex"
      flexDirection="column"
      overflowY="auto"
      bg="background"
      backgroundSize="26px 26px"
      backgroundRepeat="repeat"
    >
      <LeftPanelContent
        key={selectedGlyph?.id ?? 'none'}
        glyphMap={glyphMap}
        glyphs={glyphs}
        selectedGlyph={selectedGlyph}
      />
    </Box>
  )
}
