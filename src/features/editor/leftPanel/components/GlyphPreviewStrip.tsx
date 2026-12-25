import { Box, Button, Text } from '@chakra-ui/react'
import { forwardRef, memo, type HTMLAttributes } from 'react'
import { VirtuosoGrid, type ListRange } from 'react-virtuoso'
import type { GlyphData } from '@/domain'
import { InlineGlyphPreview } from '@/features/editor/leftPanel/components/InlineGlyphPreview'
import { getPreviewGlyphMap } from '@/features/editor/leftPanel/utils/previewGlyphMap'
import { getGlyphDisplayCharacter } from '@/lib/glyph/glyphOverview'
import { useTranslation } from 'react-i18next'

const StripList = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  function StripList({ style, children, ...props }, ref) {
    return (
      <Box
        ref={ref}
        display="flex"
        flexWrap="wrap"
        alignContent="flex-start"
        columnGap="3px"
        rowGap="3px"
        style={style}
        {...props}
      >
        {children}
      </Box>
    )
  }
)

function StripItem({
  style,
  children,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <Box style={style} {...props}>
      {children}
    </Box>
  )
}

const GRID_COMPONENTS = { List: StripList, Item: StripItem }

interface StripGlyphProps {
  glyph: GlyphData
  glyphMap: Record<string, GlyphData>
  isActive: boolean
  onSelect: (glyphId: string) => void
}

const StripGlyph = memo(function StripGlyph({
  glyph,
  glyphMap,
  isActive,
  onSelect,
}: StripGlyphProps) {
  const character = getGlyphDisplayCharacter(glyph)
  return (
    <Button
      size="sm"
      fontSize="lg"
      variant="ghost"
      minW="unset"
      p="3px"
      h="auto"
      bg={isActive ? 'primary' : 'transparent'}
      color={isActive ? 'primaryForeground' : 'foreground'}
      _hover={{
        bg: isActive ? 'primary' : 'muted',
        color: isActive ? 'primaryForeground' : 'foreground',
      }}
      onClick={() => onSelect(glyph.id)}
      aria-label={character || glyph.name}
      aria-pressed={isActive}
      title={character ? `${character} ${glyph.name}` : glyph.name}
    >
      <InlineGlyphPreview glyph={glyph} glyphMap={glyphMap} />
    </Button>
  )
})

interface GlyphPreviewStripProps {
  glyphMap: Record<string, GlyphData>
  previewGlyphId: string | null
  resultGlyphs: GlyphData[]
  onPreviewGlyphChange: (glyphId: string) => void
  onRangeChange: (range: ListRange) => void
}

export function GlyphPreviewStrip({
  glyphMap,
  previewGlyphId,
  resultGlyphs,
  onPreviewGlyphChange,
  onRangeChange,
}: GlyphPreviewStripProps) {
  const { t } = useTranslation()

  return (
    <Box bg="muted" borderRadius="sm" p="5px" h="118px" overflow="hidden">
      {resultGlyphs.length > 0 ? (
        <VirtuosoGrid
          style={{ height: '100%', width: '100%' }}
          totalCount={resultGlyphs.length}
          components={GRID_COMPONENTS}
          increaseViewportBy={120}
          rangeChanged={onRangeChange}
          itemContent={(index) => {
            const glyph = resultGlyphs[index]
            return (
              <StripGlyph
                glyph={glyph}
                glyphMap={getPreviewGlyphMap(glyph, glyphMap)}
                isActive={glyph.id === previewGlyphId}
                onSelect={onPreviewGlyphChange}
              />
            )
          }}
        />
      ) : (
        <Text fontSize="sm" color="mutedForeground">
          {t('editor.noDisplayableGlyphs')}
        </Text>
      )}
    </Box>
  )
}
