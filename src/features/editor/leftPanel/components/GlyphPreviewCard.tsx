import { Box, Button, HStack, Text, VStack } from '@chakra-ui/react'
import { memo } from 'react'
import { GlyphReadonlyReference } from '@/features/editor/leftPanel/components/GlyphReadonlyReference'
import type { GlyphData } from '@/domain'
import { useStore } from '@/store'
import { useTranslation } from 'react-i18next'

interface GlyphPreviewCardProps {
  glyph: GlyphData | null
  glyphMap: Record<string, GlyphData>
}

export const GlyphPreviewCard = memo(function GlyphPreviewCard({
  glyph,
  glyphMap,
}: GlyphPreviewCardProps) {
  const { t } = useTranslation()
  const addGlyphToEditor = useStore((state) => state.addGlyphToEditor)

  if (!glyph) {
    return null
  }

  return (
    <Box flexShrink={0} minH={0}>
      <VStack align="stretch" gap={2} h="100%">
        <HStack justify="space-between" align="center">
          <Box minW={0}>
            <Text fontSize="sm" color="foreground" fontWeight="900">
              {t('editor.componentPreview')}
            </Text>
            <Text
              fontSize="xs"
              color="mutedForeground"
              lineClamp={1}
              fontFamily="mono"
            >
              {glyph.id}
            </Text>
          </Box>
          <Button
            size="xs"
            variant="outline"
            onClick={() => addGlyphToEditor(glyph.id)}
          >
            {t('editor.addToEditor')}
          </Button>
        </HStack>
        <GlyphReadonlyReference
          key={glyph.id}
          glyph={glyph}
          glyphMap={glyphMap}
        />
      </VStack>
    </Box>
  )
})
