import { Box, Flex } from '@chakra-ui/react'
import { useMemo } from 'react'
import { LeftPanelContent } from '@/features/editor/leftPanel/components/LeftPanelContent'
import { useSettledGlyphs } from '@/features/editor/leftPanel/hooks/useSettledGlyphs'
import { ProofCard } from '@/features/editor/proof/ProofCard'

export function LeftPanel() {
  const { glyphMap, selectedGlyphId } = useSettledGlyphs()

  const glyphs = useMemo(() => Object.values(glyphMap), [glyphMap])
  const selectedGlyph = selectedGlyphId
    ? (glyphMap[selectedGlyphId] ?? null)
    : null

  return (
    <Flex
      direction="column"
      h="100%"
      bg="background"
      backgroundSize="26px 26px"
      backgroundRepeat="repeat"
    >
      <Box
        p={4}
        flex="1"
        minH={0}
        display="flex"
        flexDirection="column"
        overflowY="auto"
      >
        <LeftPanelContent
          key={selectedGlyph?.id ?? 'none'}
          glyphMap={glyphMap}
          glyphs={glyphs}
          selectedGlyph={selectedGlyph}
        />
      </Box>
      <ProofCard />
    </Flex>
  )
}
