import {
  Box,
  Button,
  Heading,
  HStack,
  IconButton,
  Input,
  Stack,
  Tag,
  Text,
} from '@chakra-ui/react'
import { Tooltip } from '@/components/ui/tooltip'
import { useCallback, useEffect, useMemo, useRef, type MouseEvent } from 'react'
import { EditPencil, Minus, Plus } from 'iconoir-react'
import { getGlyphUnicodeChar } from '@/lib/glyph/glyphUnicode'
import { MasterSwitcher } from '@/features/fontOverview/components/MasterSwitcher'
import {
  VirtuosoGrid,
  type GridStateSnapshot,
  type ListRange,
  type VirtuosoGridHandle,
} from 'react-virtuoso'
import { GlyphCard } from '@/features/fontOverview/components/GlyphCard'
import {
  OverviewGridItem,
  OverviewGridList,
} from '@/features/fontOverview/components/OverviewGridComponents'
import type { GlyphPreviewData } from '@/lib/glyph/glyphPreviewData'
import { useGlyphColorLabelDisplayMode } from '@/lib/preferences/appPreferences'
import type { GlyphData } from '@/domain'
import { useTranslation } from 'react-i18next'
import type { OverviewGridZoomLayout } from '@/features/fontOverview/utils/overviewGridZoom'

interface OverviewSection {
  id: string
  label: string
  glyphs: GlyphData[]
}

interface OverviewContentProps {
  activeSection: OverviewSection
  gridRef: React.RefObject<VirtuosoGridHandle | null>
  glyphMap: Record<string, GlyphData>
  glyphPreviews: Record<string, GlyphPreviewData>
  restoreSnapshot: GridStateSnapshot | null
  selectedGlyphIds: Set<string>
  primaryGlyph: GlyphData | null
  topGlyphId: string | null
  transitioningGlyphId?: string | null
  visibleSections: OverviewSection[]
  zoomLayout: OverviewGridZoomLayout
  zoomSizeInputValue: string
  canZoomIn: boolean
  canZoomOut: boolean
  onEnterEditor: (glyphId: string) => void
  onOpenGlyphContextMenu: (glyphId: string, event: MouseEvent) => void
  onOpenAddGlyphModal: () => void
  onGridStateChange: (state: GridStateSnapshot) => void
  onZoomSizeInputBlur: () => void
  onZoomSizeInputChange: (value: string) => void
  onZoomIn: () => void
  onZoomOut: () => void
  onRangeChange: (range: ListRange) => void
  onSelectGlyph: (glyphId: string, event: MouseEvent) => void
}

export function OverviewContent({
  activeSection,
  gridRef,
  glyphMap,
  glyphPreviews,
  restoreSnapshot,
  primaryGlyph,
  selectedGlyphIds,
  topGlyphId,
  transitioningGlyphId,
  visibleSections,
  zoomLayout,
  zoomSizeInputValue,
  canZoomIn,
  canZoomOut,
  onEnterEditor,
  onOpenGlyphContextMenu,
  onOpenAddGlyphModal,
  onGridStateChange,
  onZoomSizeInputBlur,
  onZoomSizeInputChange,
  onZoomIn,
  onZoomOut,
  onRangeChange,
  onSelectGlyph,
}: OverviewContentProps) {
  const { t } = useTranslation()
  const glyphColorLabelDisplayMode = useGlyphColorLabelDisplayMode()

  const gridComponents = useMemo(
    () => ({
      List: OverviewGridList,
      Item: OverviewGridItem,
    }),
    []
  )
  const restoreFrameRef = useRef<number | null>(null)
  const restoredSnapshotRef = useRef<GridStateSnapshot | null>(null)

  const getItemKey = useCallback(
    (index: number) => activeSection.glyphs[index]?.id ?? index,
    [activeSection.glyphs]
  )
  const restoreTopIndex = useMemo(
    () =>
      topGlyphId
        ? activeSection.glyphs.findIndex((glyph) => glyph.id === topGlyphId)
        : -1,
    [activeSection.glyphs, topGlyphId]
  )
  useEffect(
    () => () => {
      if (restoreFrameRef.current !== null) {
        window.cancelAnimationFrame(restoreFrameRef.current)
        restoreFrameRef.current = null
      }
    },
    []
  )

  const cancelPendingRestore = useCallback(() => {
    if (restoreFrameRef.current !== null) {
      window.cancelAnimationFrame(restoreFrameRef.current)
      restoreFrameRef.current = null
    }
  }, [])

  useEffect(() => {
    restoredSnapshotRef.current = null
  }, [restoreSnapshot])

  const handleReadyStateChange = useCallback(
    (ready: boolean) => {
      if (!ready) {
        return
      }

      if (restoreSnapshot && restoredSnapshotRef.current !== restoreSnapshot) {
        restoredSnapshotRef.current = restoreSnapshot
        cancelPendingRestore()
        restoreFrameRef.current = window.requestAnimationFrame(() => {
          restoreFrameRef.current = null
          gridRef.current?.scrollTo({
            top: restoreSnapshot.scrollTop,
          })
        })
        return
      }

      if (restoreSnapshot || restoreTopIndex < 0) {
        return
      }

      cancelPendingRestore()
      gridRef.current?.scrollToIndex({
        index: restoreTopIndex,
        align: 'start',
      })
    },
    [cancelPendingRestore, gridRef, restoreSnapshot, restoreTopIndex]
  )

  return (
    <Box
      h="100%"
      overflow="hidden"
      position="relative"
      bg="background"
      backgroundImage="var(--field-plus-pattern)"
      backgroundSize="26px 26px"
      backgroundRepeat="repeat"
    >
      <Box h="100%" p={{ base: 3, lg: 5 }}>
        <Stack gap={{ base: 3, lg: 5 }} h="100%">
          <HStack
            justify="space-between"
            align={{ base: 'center', lg: 'flex-start' }}
            gap={4}
            wrap={{ base: 'wrap', lg: 'nowrap' }}
          >
            <Box>
              <Text
                display={{ base: 'none', lg: 'block' }}
                fontSize="10px"
                color="mutedForeground"
                fontFamily="mono"
                fontWeight="900"
                letterSpacing="0.16em"
              >
                {t('fontOverview.glyphIndexTotalField')}
              </Text>
              <Heading
                color="foreground"
                fontSize={{ base: '26px', lg: '52px' }}
                lineHeight={{ base: '1', lg: '0.86' }}
                letterSpacing="0"
              >
                {t('fontOverview.glyphOverview')}
              </Heading>
              <Text
                display={{ base: 'none', lg: 'block' }}
                fontSize="sm"
                color="mutedForeground"
                mt={2}
              >
                {t('fontOverview.glyphCardHint')}
              </Text>
            </Box>
            <HStack gap={3} flexShrink={0} align="center">
              <MasterSwitcher />
              <Button
                size="sm"
                flexShrink={0}
                variant="solid"
                fontWeight="900"
                _hover={{ bg: 'yellow.200' }}
                _active={{ bg: 'primary' }}
                onClick={onOpenAddGlyphModal}
              >
                {t('fontOverview.addGlyphButton')}
              </Button>
            </HStack>
          </HStack>

          {visibleSections.length === 0 ? (
            <Box p={10} bg="card" borderRadius="sm">
              <Text color="mutedForeground">
                {t('fontOverview.noMatchingGlyphs')}
              </Text>
            </Box>
          ) : (
            <Box
              p={{ base: 2, lg: 4 }}
              bg="card"
              borderRadius="sm"
              flex={1}
              minH={0}
              display="flex"
              flexDirection="column"
            >
              <HStack justify="space-between" mb={{ base: 2, lg: 4 }}>
                <Heading size="sm" color="foreground" textTransform="uppercase">
                  {activeSection.label}
                </Heading>
                <Tag.Root size="sm" variant="subtle">
                  {activeSection.glyphs.length}
                </Tag.Root>
              </HStack>

              <Box
                flex={1}
                minH={0}
                css={{
                  '--overview-card-min-width': `${zoomLayout.cardMinWidth}px`,
                  '--overview-grid-gap': `${zoomLayout.gap}px`,
                }}
              >
                <VirtuosoGrid
                  key={zoomLayout.id}
                  ref={gridRef}
                  style={{ height: '100%', width: '100%' }}
                  totalCount={activeSection.glyphs.length}
                  computeItemKey={getItemKey}
                  initialTopMostItemIndex={
                    restoreTopIndex >= 0
                      ? { index: restoreTopIndex, align: 'start' }
                      : { index: 0, align: 'start' }
                  }
                  restoreStateFrom={restoreSnapshot}
                  rangeChanged={onRangeChange}
                  readyStateChanged={handleReadyStateChange}
                  stateChanged={onGridStateChange}
                  increaseViewportBy={{ top: 320, bottom: 480 }}
                  components={gridComponents}
                  itemContent={(index) => {
                    const glyph = activeSection.glyphs[index]
                    return (
                      <GlyphCard
                        glyph={glyph}
                        glyphMap={glyphMap}
                        preview={glyphPreviews[glyph.id] ?? null}
                        cardHeight={zoomLayout.cardHeight}
                        previewHeight={zoomLayout.previewHeight}
                        showGlyphName={zoomLayout.showGlyphName}
                        colorLabelDisplayMode={glyphColorLabelDisplayMode}
                        isSelected={selectedGlyphIds.has(glyph.id)}
                        isTransitioning={transitioningGlyphId === glyph.id}
                        onEnterEditor={onEnterEditor}
                        onOpenContextMenu={onOpenGlyphContextMenu}
                        onSelectGlyph={onSelectGlyph}
                      />
                    )
                  }}
                />
              </Box>
            </Box>
          )}
        </Stack>
      </Box>
      {primaryGlyph ? (
        <Button
          display={{ base: 'inline-flex', lg: 'none' }}
          position="absolute"
          left={5}
          bottom={5}
          zIndex={2}
          h="42px"
          maxW="calc(100% - 220px)"
          boxShadow="floating"
          onClick={() => onEnterEditor(primaryGlyph.id)}
        >
          <EditPencil width={18} height={18} aria-hidden="true" />
          <Text as="span" truncate>
            {t('workspaceLayout.openEditor', {
              glyph: getGlyphUnicodeChar(primaryGlyph) ?? primaryGlyph.id,
            })}
          </Text>
        </Button>
      ) : null}
      <HStack
        position="absolute"
        right={5}
        bottom={5}
        zIndex={2}
        gap={1}
        p={1}
        bg="card"
        border="1px solid"
        borderColor="border"
        borderRadius="sm"
        boxShadow="floating"
      >
        <Tooltip content={t('fontOverview.zoomOut')}>
          <IconButton
            aria-label={t('fontOverview.zoomOut')}
            disabled={!canZoomOut}
            size="sm"
            variant="ghost"
            onClick={onZoomOut}
          >
            <Minus width={16} height={16} aria-hidden="true" />
          </IconButton>
        </Tooltip>
        <Input
          aria-label={t('fontOverview.zoomSize')}
          value={zoomSizeInputValue}
          type="text"
          inputMode="decimal"
          w="76px"
          h={8}
          px={2}
          textAlign="center"
          fontFamily="mono"
          fontSize="xs"
          fontWeight="900"
          onBlur={onZoomSizeInputBlur}
          onChange={(event) => onZoomSizeInputChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.currentTarget.blur()
            }
          }}
        />
        <Tooltip content={t('fontOverview.zoomIn')}>
          <IconButton
            aria-label={t('fontOverview.zoomIn')}
            disabled={!canZoomIn}
            size="sm"
            variant="ghost"
            onClick={onZoomIn}
          >
            <Plus width={16} height={16} aria-hidden="true" />
          </IconButton>
        </Tooltip>
      </HStack>
    </Box>
  )
}
