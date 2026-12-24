import { Box, Button, HStack, IconButton, Tabs, Text } from '@chakra-ui/react'
import { NavArrowRight } from 'iconoir-react'
import { memo, type MouseEvent } from 'react'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Tooltip } from '@/components/ui/tooltip'
import { useRightPanelModel } from '@/features/common/glyphInspector/hooks/useRightPanelModel'
import {
  SlidingTabList,
  SlidingTabsRoot,
} from '@/features/common/SlidingTabList'
import { CornerCard } from '@/features/editor/windows/CornerCard'
import { EDGE, WINDOW_TOP } from '@/features/editor/windows/freeArea'
import { GlyphPageView } from '@/features/editor/windows/GlyphPageView'
import { GlyphTab } from '@/features/editor/windows/GlyphTab'
import { focusOpener, OPENER } from '@/features/editor/windows/opener'
import { useIsLeaving } from '@/features/editor/windows/useIsLeaving'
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

const TABS_HEIGHT = 60

const TABS = ['selection', 'glyph'] as const

const useTabLabels = () => {
  const { t } = useTranslation()
  const isWide = useIsWide()
  return {
    selection: t(isWide ? 'editor.windows.selection' : 'editor.windows.adjust'),
    glyph: t('editor.windows.glyph'),
  }
}

// A click with the pointer leaves the arrow keys to the canvas.
const isByKey = ({ detail }: MouseEvent) => detail === 0

const focusShownTab = () =>
  document
    .querySelector<HTMLElement>(
      '[data-window=details] [role=tab][aria-selected=true]'
    )
    ?.focus()

// What is left of the window when it is folded away.
function FoldedDetails() {
  const { t } = useTranslation()
  const labels = useTabLabels()
  const shownTab = useWindowStore((state) => state.tab)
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
          {...(tab === shownTab ? { [OPENER]: 'details' } : {})}
          onClick={(event) => {
            flushSync(() => showDetails(tab))
            if (isByKey(event)) focusShownTab()
          }}
        >
          {labels[tab]}
        </Button>
      ))}
    </CornerCard>
  )
}

// The tabs with the button that folds them away.
const TabRow = memo(function TabRow({ tab }: { tab: (typeof TABS)[number] }) {
  const { t } = useTranslation()
  const labels = useTabLabels()
  return (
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
          onClick={(event) => {
            flushSync(() => foldDetails(true))
            if (isByKey(event)) focusOpener('details')
          }}
        >
          <NavArrowRight width={18} height={18} aria-hidden="true" />
        </IconButton>
      </Tooltip>
    </HStack>
  )
})

// Follows every edit and click, unlike what is around it.
const TabPanels = memo(function TabPanels({
  shownTab,
}: {
  shownTab: (typeof TABS)[number] | null
}) {
  const { t } = useTranslation()
  const panel = useRightPanelModel()
  const page = useWindowStore((state) => state.page)
  // Another tab comes in a moment, so this one is not emptied before.
  const isLeaving = useIsLeaving()
  const { glyph } = panel
  return (
    <Box px={4} pb={3} pt={1}>
      {!glyph ? (
        <Text fontSize="xs" color="mutedForeground">
          {t('editor.noGlyphSelected')}
        </Text>
      ) : (
        <>
          <Tabs.Content
            value="0"
            p={0}
            // What it shows is not selected any more.
            onClickCapture={(event) => {
              if (!isLeaving) return
              event.preventDefault()
              event.stopPropagation()
            }}
          >
            <SelectionTab
              panel={panel}
              glyph={glyph}
              isShown={shownTab === 'selection' && !isLeaving}
            />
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
              <GlyphTab
                panel={panel}
                glyph={glyph}
                isShown={shownTab === 'glyph'}
              />
            )}
          </Tabs.Content>
        </>
      )}
    </Box>
  )
})

export function DetailsWindow() {
  const { t } = useTranslation()
  const labels = useTabLabels()
  const isWide = useIsWide()
  const isRoomy = useIsRoomy()
  const isFolded = useWindowStore((state) => isDetailsFolded(state, isRoomy))
  const sheet = useWindowStore((state) => state.sheet)
  const wideTab = useWindowStore((state) => state.tab)
  const tab = isWide || !sheet || sheet === 'compare' ? wideTab : sheet
  const isShown = isWide
    ? !isFolded
    : sheet === 'selection' || sheet === 'glyph'

  return (
    <>
      {isWide && isFolded ? <FoldedDetails /> : null}
      <WindowFrame
        name="details"
        label={isWide ? t('editor.windows.details') : labels[tab]}
        side="right"
        maxHeight={ABOVE_ZOOM}
        stickyHeight={isWide ? TABS_HEIGHT : 0}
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
          {isWide ? <TabRow tab={tab} /> : null}
          <TabPanels shownTab={isShown ? tab : null} />
        </SlidingTabsRoot>
      </WindowFrame>
    </>
  )
}
