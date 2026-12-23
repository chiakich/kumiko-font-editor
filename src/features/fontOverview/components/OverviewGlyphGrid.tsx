import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type RefObject,
} from 'react'
import {
  VirtuosoGrid,
  type GridStateSnapshot,
  type ListRange,
  type VirtuosoGridHandle,
} from 'react-virtuoso'
import type { GlyphData } from '@/domain'
import { GlyphCard } from '@/features/fontOverview/components/GlyphCard'
import {
  OverviewGridItem,
  OverviewGridList,
} from '@/features/fontOverview/components/OverviewGridComponents'
import type { LoadGlyphGeometry } from '@/features/fontOverview/hooks/useGlyphGeometryLoader'
import { useOverviewGlyphPreviews } from '@/features/fontOverview/hooks/useOverviewGlyphPreviews'
import {
  collectOverviewGeometryGlyphIds,
  collectUnloadedOverviewGeometryGlyphIds,
  OVERVIEW_MAX_RESIDENT_GLYPH_GEOMETRY,
  snapOverviewRange,
} from '@/features/fontOverview/utils/overviewGeometryWindow'
import type { OverviewGridZoomLayout } from '@/features/fontOverview/utils/overviewGridZoom'
import type { GlyphPreviewData } from '@/lib/glyph/glyphPreviewData'
import { useGlyphColorLabelDisplayMode } from '@/lib/preferences/appPreferences'
import { useStore } from '@/store'

const GRID_COMPONENTS = { List: OverviewGridList, Item: OverviewGridItem }
const NO_GLYPHS: Record<string, GlyphData> = {}

interface OverviewGlyphGridProps {
  activeSection: { id: string; glyphs: GlyphData[] }
  gridRef: RefObject<VirtuosoGridHandle | null>
  restoreSnapshot: GridStateSnapshot | null
  selectedGlyphIds: Set<string>
  transitioningGlyphId?: string | null
  zoomLayout: OverviewGridZoomLayout
  onEnterEditor: (glyphId: string) => void
  onGridStateChange: (state: GridStateSnapshot) => void
  onLoadGlyphGeometry: LoadGlyphGeometry
  onOpenGlyphContextMenu: (glyphId: string, event: MouseEvent) => void
  onRangeChange: (range: ListRange) => void
  onSelectGlyph: (glyphId: string, event: MouseEvent) => void
}

// What changes while scrolling stays in here, away from the rest of the screen.
export function OverviewGlyphGrid({
  onLoadGlyphGeometry,
  onRangeChange,
  ...props
}: OverviewGlyphGridProps) {
  const { activeSection } = props
  const activeMasterId = useStore((state) => state.activeMasterId)
  const glyphEditTimes = useStore((state) => state.glyphEditTimes)
  const glyphMap = useStore((state) => state.fontData?.glyphs) ?? NO_GLYPHS
  const unitsPerEm = useStore((state) => state.fontData?.unitsPerEm)
  const [range, setRange] = useState({
    sectionId: activeSection.id,
    startIndex: 0,
    endIndex: 0,
  })
  const requestIdRef = useRef(0)

  const glyphIds = useMemo(
    () =>
      collectOverviewGeometryGlyphIds(
        activeSection.glyphs,
        range.sectionId === activeSection.id
          ? range
          : { startIndex: 0, endIndex: 0 }
      ),
    [activeSection.glyphs, activeSection.id, range]
  )
  const unloadedGlyphIds = useMemo(
    () => collectUnloadedOverviewGeometryGlyphIds(glyphIds, glyphMap),
    [glyphIds, glyphMap]
  )
  const glyphPreviews = useOverviewGlyphPreviews({
    activeMasterId,
    glyphEditTimes,
    glyphIds,
    glyphMap,
    unitsPerEm,
  })

  useEffect(() => {
    requestIdRef.current += 1
    if (unloadedGlyphIds.length === 0) {
      return
    }

    const requestId = requestIdRef.current
    void onLoadGlyphGeometry(glyphIds, {
      maxLoadedGlyphs: OVERVIEW_MAX_RESIDENT_GLYPH_GEOMETRY,
      shouldHydrate: () => requestIdRef.current === requestId,
    })
  }, [glyphIds, onLoadGlyphGeometry, unloadedGlyphIds])

  const handleRangeChange = useCallback(
    (visibleRange: ListRange) => {
      onRangeChange(visibleRange)
      const next = snapOverviewRange(visibleRange)
      setRange((current) =>
        current.sectionId === activeSection.id &&
        current.startIndex === next.startIndex &&
        current.endIndex === next.endIndex
          ? current
          : { ...next, sectionId: activeSection.id }
      )
    },
    [activeSection.id, onRangeChange]
  )

  return (
    <GlyphGridViewport
      {...props}
      key={props.zoomLayout.id}
      glyphPreviews={glyphPreviews}
      onRangeChange={handleRangeChange}
    />
  )
}

function GlyphGridViewport({
  activeSection,
  glyphPreviews,
  gridRef,
  restoreSnapshot,
  selectedGlyphIds,
  transitioningGlyphId,
  zoomLayout,
  onEnterEditor,
  onGridStateChange,
  onOpenGlyphContextMenu,
  onRangeChange,
  onSelectGlyph,
}: Omit<OverviewGlyphGridProps, 'onLoadGlyphGeometry'> & {
  glyphPreviews: Record<string, GlyphPreviewData>
}) {
  const colorLabelDisplayMode = useGlyphColorLabelDisplayMode()
  // Only where a new grid starts; following it would render on every row.
  const [topGlyphId] = useState(() => useStore.getState().overviewTopGlyphId)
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
    <VirtuosoGrid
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
      components={GRID_COMPONENTS}
      itemContent={(index) => {
        const glyph = activeSection.glyphs[index]
        return (
          <GlyphCard
            glyph={glyph}
            preview={glyphPreviews[glyph.id] ?? null}
            cardHeight={zoomLayout.cardHeight}
            previewHeight={zoomLayout.previewHeight}
            showGlyphName={zoomLayout.showGlyphName}
            colorLabelDisplayMode={colorLabelDisplayMode}
            isSelected={selectedGlyphIds.has(glyph.id)}
            isTransitioning={transitioningGlyphId === glyph.id}
            onEnterEditor={onEnterEditor}
            onOpenContextMenu={onOpenGlyphContextMenu}
            onSelectGlyph={onSelectGlyph}
          />
        )
      }}
    />
  )
}
