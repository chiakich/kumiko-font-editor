import { Box, Button, HStack, IconButton, Tabs, Text } from '@chakra-ui/react'
import { NavArrowRight } from 'iconoir-react'
import { useTranslation } from 'react-i18next'
import { Tooltip } from '@/components/ui/tooltip'
import type { useRightPanelModel } from '@/features/common/glyphInspector/hooks/useRightPanelModel'
import {
  SlidingTabList,
  SlidingTabsRoot,
} from '@/features/common/SlidingTabList'
import { CornerCard } from '@/features/editor/windows/CornerCard'
import { EDGE, WINDOW_TOP } from '@/features/editor/windows/freeArea'
import { GlyphPageView } from '@/features/editor/windows/GlyphPageView'
import { GlyphTab } from '@/features/editor/windows/GlyphTab'
import { SelectionTab } from '@/features/editor/windows/SelectionTab'
import { WindowFrame } from '@/features/editor/windows/WindowFrame'
import { useIsRoomy, useIsWide } from '@/features/editor/windows/windowSize'
import {
  foldDetails,
  isDetailsFolded,
  leaveSheets,
  showDetails,
  showPage,
  useWindowStore,
} from '@/features/editor/windows/windowStore'

// The zoom buttons stay in sight.
const ABOVE_ZOOM = `calc(100% - ${2 * WINDOW_TOP}px)`

const TABS = ['selection', 'glyph'] as const

const useTabLabels = () => {
  const { t } = useTranslation()
  const isWide = useIsWide()
  return {
    selection: t(isWide ? 'editor.windows.selection' : 'editor.windows.adjust'),
    glyph: t('editor.windows.glyph'),
  }
}

// What is left of the window when it is folded away.
function FoldedDetails() {
  const { t } = useTranslation()
  const labels = useTabLabels()
  return (
    <CornerCard
      top={`${WINDOW_TOP}px`}
      right={`${EDGE}px`}
      role="group"
      aria-label={t('editor.windows.details')}
    >
      {TABS.map((tab) => (
        <Button
          key={tab}
          size="sm"
          h={8}
          px={2.5}
          fontSize="xs"
          variant="ghost"
          aria-expanded={false}
          onClick={() => showDetails(tab)}
        >
          {labels[tab]}
        </Button>
      ))}
    </CornerCard>
  )
}

export function DetailsWindow({
  panel,
}: {
  panel: ReturnType<typeof useRightPanelModel>
}) {
  const { t } = useTranslation()
  const labels = useTabLabels()
  const isWide = useIsWide()
  const isRoomy = useIsRoomy()
  const isFolded = useWindowStore((state) => isDetailsFolded(state, isRoomy))
  const page = useWindowStore((state) => state.page)
  const sheet = useWindowStore((state) => state.sheet)
  const wideTab = useWindowStore((state) => state.tab)
  const tab = isWide || !sheet || sheet === 'compare' ? wideTab : sheet
  const isShown = isWide
    ? !isFolded
    : sheet === 'selection' || sheet === 'glyph'
  const { glyph } = panel

  return (
    <>
      {isWide && isFolded ? <FoldedDetails /> : null}
      <WindowFrame
        name="details"
        label={isWide ? t('editor.windows.details') : labels[tab]}
        side="right"
        maxHeight={ABOVE_ZOOM}
        isShown={isShown}
        onClose={isWide ? undefined : leaveSheets}
      >
        <SlidingTabsRoot
          size="sm"
          value={String(TABS.indexOf(tab))}
          onValueChange={({ value }) =>
            useWindowStore.setState({ tab: TABS[Number(value)] })
          }
        >
          {isWide ? (
            <HStack
              gap={1}
              position="sticky"
              top={0}
              zIndex={2}
              bg="card"
              px={3}
              pt={3}
              pb={2}
            >
              <SlidingTabList
                activeIndex={TABS.indexOf(tab)}
                labels={TABS.map((name) => (
                  <Text
                    key={name}
                    as="span"
                    fontSize="xs"
                    fontWeight="800"
                    lineHeight={1}
                  >
                    {labels[name]}
                  </Text>
                ))}
                layoutGroupId="editor-details-tabs"
                aria-label={t('editor.windows.details')}
                flex="1"
                css={{
                  '--sliding-tab-active-bg': 'var(--chakra-colors-primary)',
                  '--sliding-tab-active-color':
                    'var(--chakra-colors-primaryForeground)',
                  '& > *': { flex: 1 },
                }}
              />
              <Tooltip content={t('editor.windows.fold')}>
                <IconButton
                  size="sm"
                  boxSize={8}
                  variant="ghost"
                  aria-label={t('editor.windows.fold')}
                  aria-expanded
                  _expanded={{ bg: 'transparent' }}
                  onClick={() => foldDetails(true)}
                >
                  <NavArrowRight width={18} height={18} aria-hidden="true" />
                </IconButton>
              </Tooltip>
            </HStack>
          ) : null}
          <Box px={4} pb={3} pt={1}>
            {!glyph ? (
              <Text fontSize="xs" color="mutedForeground">
                {t('editor.noGlyphSelected')}
              </Text>
            ) : (
              <>
                <Tabs.Content value="0" p={0}>
                  <SelectionTab panel={panel} glyph={glyph} />
                </Tabs.Content>
                <Tabs.Content
                  value="1"
                  p={0}
                  onKeyDown={(event) => {
                    if (
                      page &&
                      event.key === 'Escape' &&
                      !event.defaultPrevented &&
                      event.target instanceof HTMLButtonElement &&
                      event.currentTarget.contains(event.target)
                    ) {
                      event.stopPropagation()
                      showPage(null)
                    }
                  }}
                >
                  {page ? (
                    <GlyphPageView page={page} panel={panel} glyph={glyph} />
                  ) : (
                    <GlyphTab panel={panel} glyph={glyph} />
                  )}
                </Tabs.Content>
              </>
            )}
          </Box>
        </SlidingTabsRoot>
      </WindowFrame>
    </>
  )
}
