import { Box } from '@chakra-ui/react'
import { useMemo } from 'react'
import { LeftPanelContent } from '@/features/editor/leftPanel/components/LeftPanelContent'
import { useSettledGlyphs } from '@/features/editor/leftPanel/hooks/useSettledGlyphs'

export function LeftPanel() {
  const { glyphMap, selectedGlyphId } = useSettledGlyphs()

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
