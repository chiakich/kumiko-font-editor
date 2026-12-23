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
import type { MouseEvent } from 'react'
import { EditPencil, Minus, Plus } from 'iconoir-react'
import { getGlyphUnicodeChar } from '@/lib/glyph/glyphUnicode'
import { MasterSwitcher } from '@/features/fontOverview/components/MasterSwitcher'
import type {
  GridStateSnapshot,
  ListRange,
  VirtuosoGridHandle,
} from 'react-virtuoso'
import { OverviewGlyphGrid } from '@/features/fontOverview/components/OverviewGlyphGrid'
import type { LoadGlyphGeometry } from '@/features/fontOverview/hooks/useGlyphGeometryLoader'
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
  restoreSnapshot: GridStateSnapshot | null
  selectedGlyphIds: Set<string>
  primaryGlyph: GlyphData | null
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
  onLoadGlyphGeometry: LoadGlyphGeometry
  onRangeChange: (range: ListRange) => void
  onSelectGlyph: (glyphId: string, event: MouseEvent) => void
}

export function OverviewContent({
  activeSection,
  gridRef,
  restoreSnapshot,
  primaryGlyph,
  selectedGlyphIds,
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
  onLoadGlyphGeometry,
  onRangeChange,
  onSelectGlyph,
}: OverviewContentProps) {
  const { t } = useTranslation()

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
                <OverviewGlyphGrid
                  activeSection={activeSection}
                  gridRef={gridRef}
                  restoreSnapshot={restoreSnapshot}
                  selectedGlyphIds={selectedGlyphIds}
                  transitioningGlyphId={transitioningGlyphId}
                  zoomLayout={zoomLayout}
                  onEnterEditor={onEnterEditor}
                  onGridStateChange={onGridStateChange}
                  onLoadGlyphGeometry={onLoadGlyphGeometry}
                  onOpenGlyphContextMenu={onOpenGlyphContextMenu}
                  onRangeChange={onRangeChange}
                  onSelectGlyph={onSelectGlyph}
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
