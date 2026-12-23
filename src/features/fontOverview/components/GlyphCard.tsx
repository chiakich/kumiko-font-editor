import { Box, Flex, HStack, Stack, Text } from '@chakra-ui/react'
import { ChatBubbleEmpty } from 'iconoir-react'
import { memo, useCallback, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  GlyphPreview,
  GlyphPreviewArtwork,
} from '@/features/common/glyphPreview/GlyphPreview'
import { kumikoColorToDisplayCssRgba } from '@/lib/color/kumikoColor'
import { useResolvedColorMode } from '@/lib/preferences/colorMode'
import { countOpenComments } from '@/lib/glyph/glyphComments'
import { needsReview } from '@/lib/glyph/glyphReview'
import type { GlyphPreviewData } from '@/lib/glyph/glyphPreviewData'
import type { GlyphColorLabelDisplayMode } from '@/lib/preferences/appPreferences'
import type { GlyphData } from '@/domain'
import { getBatchLayer } from '@/font/designspaceLocation'
import { useStore } from '@/store'

interface GlyphCardProps {
  glyph: GlyphData
  preview: GlyphPreviewData | null
  cardHeight: number
  colorLabelDisplayMode: GlyphColorLabelDisplayMode
  previewHeight: number
  showGlyphName: boolean
  isSelected: boolean
  isTransitioning?: boolean
  onEnterEditor: (glyphId: string) => void
  onOpenContextMenu: (glyphId: string, event: MouseEvent) => void
  onSelectGlyph: (glyphId: string, event: MouseEvent) => void
}

// Only a card without artwork follows the glyph map, which changes on every
// batch of outlines loaded while scrolling.
function PendingGlyphPreview({ glyph }: { glyph: GlyphData }) {
  const glyphMap = useStore((state) => state.fontData?.glyphs)
  const activeMasterId = useStore((state) => state.activeMasterId)
  const current = glyphMap?.[glyph.id] ?? glyph
  return (
    <GlyphPreview
      glyph={current}
      glyphMap={glyphMap ?? {}}
      layerId={getBatchLayer(current, activeMasterId)?.id}
    />
  )
}

export const GlyphCard = memo(function GlyphCard({
  glyph,
  preview,
  cardHeight,
  colorLabelDisplayMode,
  previewHeight,
  showGlyphName,
  isSelected,
  isTransitioning,
  onEnterEditor,
  onOpenContextMenu,
  onSelectGlyph,
}: GlyphCardProps) {
  const handleClick = useCallback(
    (event: MouseEvent) => {
      onSelectGlyph(glyph.id, event)
    },
    [glyph.id, onSelectGlyph]
  )

  const handleMouseDown = useCallback((event: MouseEvent) => {
    if (event.shiftKey || event.metaKey || event.ctrlKey) {
      event.preventDefault()
    }
  }, [])

  const handleDoubleClick = useCallback(
    (event: MouseEvent) => {
      event.preventDefault()
      onEnterEditor(glyph.id)
    },
    [glyph.id, onEnterEditor]
  )
  const handleContextMenu = useCallback(
    (event: MouseEvent) => {
      onOpenContextMenu(glyph.id, event)
    },
    [glyph.id, onOpenContextMenu]
  )

  const hasFullCardColor = Boolean(
    glyph.color && colorLabelDisplayMode === 'card'
  )
  const showColorDot = Boolean(glyph.color && colorLabelDisplayMode === 'dot')
  const openCommentCount = countOpenComments(glyph)
  const colorMode = useResolvedColorMode()
  const { t } = useTranslation()
  const cardColorOverlay = glyph.color
    ? `linear-gradient(${kumikoColorToDisplayCssRgba(
        glyph.color,
        colorMode,
        0.6
      )}, ${kumikoColorToDisplayCssRgba(glyph.color, colorMode, 0.6)})`
    : undefined

  return (
    <Box
      p={1}
      h={`${cardHeight}px`}
      overflow="hidden"
      css={{
        contain: 'layout paint style',
      }}
      position="relative"
      borderRadius="control"
      bg={isSelected ? 'primary' : 'card'}
      // selected chip is always yellow → force fixed dark ink so the glyph
      // (fill=currentColor) and label stay readable in dark mode too
      color={isSelected ? 'primaryForeground' : undefined}
      bgImage={hasFullCardColor && !isSelected ? cardColorOverlay : undefined}
      boxShadow="none"
      transition="background 60ms ease"
      userSelect="none"
      // Without this a double tap zooms the page instead of opening the glyph.
      touchAction="manipulation"
      onClick={handleClick}
      onContextMenu={handleContextMenu}
      onDoubleClick={handleDoubleClick}
      onMouseDown={handleMouseDown}
    >
      {showColorDot && glyph.color ? (
        <Box
          position="absolute"
          top="5px"
          right="5px"
          zIndex={1}
          w="10px"
          h="10px"
          borderRadius="full"
          bg={kumikoColorToDisplayCssRgba(glyph.color, colorMode)}
          boxShadow="0 0 0 1px rgba(8, 11, 13, 0.36), 0 0 0 2px rgba(255, 255, 255, 0.72)"
          pointerEvents="none"
        />
      ) : null}
      {openCommentCount > 0 ? (
        <HStack
          position="absolute"
          top="3px"
          right={showColorDot ? '19px' : '3px'}
          zIndex={1}
          gap="2px"
          px="4px"
          borderRadius="sm"
          bg="foreground"
          color="background"
          fontSize="10px"
          lineHeight="16px"
          pointerEvents="none"
          role="img"
          aria-label={t('editor.comments.openCount', {
            count: openCommentCount,
          })}
        >
          <ChatBubbleEmpty width={10} height={10} aria-hidden="true" />
          {openCommentCount}
        </HStack>
      ) : null}
      {needsReview(glyph) ? (
        <Text
          position="absolute"
          top="3px"
          left="3px"
          zIndex={1}
          px="4px"
          borderRadius="sm"
          bg="foreground"
          color="background"
          fontSize="10px"
          lineHeight="16px"
          pointerEvents="none"
        >
          {t('glyphInspector.reviewBadge')}
        </Text>
      ) : null}
      <Stack gap={showGlyphName ? 1 : 0} h="100%">
        <Flex
          align="center"
          justify="center"
          h={`${previewHeight}px`}
          minH={0}
          overflow="hidden"
          borderRadius="control"
        >
          <Box
            data-overview-glyph-preview-id={glyph.id}
            w="100%"
            h="100%"
            style={
              isTransitioning
                ? { viewTransitionName: 'glyph-preview' }
                : undefined
            }
          >
            {preview ? (
              <GlyphPreviewArtwork glyph={glyph} preview={preview} />
            ) : (
              <PendingGlyphPreview glyph={glyph} />
            )}
          </Box>
        </Flex>

        {showGlyphName ? (
          <Text
            fontSize="xs"
            color={isSelected ? 'primaryForeground' : 'mutedForeground'}
            lineClamp={1}
            textAlign="center"
            fontFamily="mono"
          >
            {glyph.id}
          </Text>
        ) : null}
      </Stack>
    </Box>
  )
})
