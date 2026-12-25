import '@/lib/registerPaper'
import { toaster } from '@/components/ui/toaster'
import { InfoCircle, Search, ViewGrid } from 'iconoir-react'
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type MouseEvent,
} from 'react'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { GlyphData, KumikoColor } from '@/domain'
import { useStore } from '@/store'
import { getGlyphMapIndex } from '@/store/glyphMapIndex'
import { WorkspaceLayout } from '@/features/common/workspaceLayout/WorkspaceLayout'
import type { WorkspacePane } from '@/features/common/workspaceLayout/workspacePane'
import { getGlyphUnicodeChar } from '@/lib/glyph/glyphUnicode'
import { areKumikoColorsEqual } from '@/lib/color/kumikoColor'
import {
  buildGlyphPreviewData,
  buildGlyphPreviewFontRect,
} from '@/lib/glyph/glyphOverview'
import { setEditorViewTransitionLandingGlyphId } from '@/features/common/viewTransition/editorViewTransitionLandingStore'
import { setPendingEditorViewportRect } from '@/features/common/viewTransition/pendingEditorViewport'
import { preloadEditorLayout } from '@/features/common/viewTransition/preloadEditorLayout'
import { AddGlyphModal } from '@/features/fontOverview/components/AddGlyphModal'
import { shouldIgnoreGlobalShortcut } from '@/features/common/keyboardShortcutTargets'
import {
  OverviewGlyphContextMenu,
  type OverviewGlyphContextMenuColor,
} from '@/features/fontOverview/components/OverviewGlyphContextMenu/OverviewGlyphContextMenu'
import { OverviewContent } from '@/features/fontOverview/components/OverviewContent'
import { OverviewSidebar } from '@/features/fontOverview/components/leftPanel/OverviewSidebar'
import { OverviewRightPanel } from '@/features/fontOverview/components/rightPanel/OverviewRightPanel'
import { useAddGlyphsFlow } from '@/features/fontOverview/hooks/useAddGlyphsFlow'
import { useCloseProjectWithDraftSave } from '@/features/fontOverview/hooks/useCloseProjectWithDraftSave'
import { useHistoryShortcuts } from '@/features/fontOverview/hooks/useHistoryShortcuts'
import { useOverviewGridPersistence } from '@/features/fontOverview/hooks/useOverviewGridPersistence'
import { useGlyphGeometryLoader } from '@/features/fontOverview/hooks/useGlyphGeometryLoader'
import { useOverviewSections } from '@/features/common/overviewSections/useOverviewSections'
import { useOverviewSelection } from '@/features/fontOverview/hooks/useOverviewSelection'
import { consumeAddGlyphModalForNewProject } from '@/features/common/navigation/newProjectIntent'
import {
  buildOverviewGridZoomLayout,
  clampOverviewGridSizePx,
  DEFAULT_OVERVIEW_GRID_SIZE_PX,
  formatOverviewGridSizeInput,
  MAX_OVERVIEW_GRID_SIZE_PX,
  MIN_OVERVIEW_GRID_SIZE_PX,
  NARROW_OVERVIEW_GRID_SIZE_PX,
  OVERVIEW_GRID_SIZE_STEP_BY_UNIT,
  overviewGridSizeUnitToPx,
  overviewGridSizePxToUnit,
  parseOverviewGridSizeInput,
  type OverviewGridSizeUnit,
} from '@/features/fontOverview/utils/overviewGridZoom'

const OVERVIEW_GRID_SIZE_INPUT_DEBOUNCE_MS = 250

const getSharedGlyphColor = (
  glyphIds: string[],
  glyphMap: Record<string, GlyphData>
): OverviewGlyphContextMenuColor => {
  const glyphs = glyphIds.flatMap((glyphId) => glyphMap[glyphId] ?? [])
  const firstColor = glyphs[0]?.color ?? null
  return glyphs.every((glyph) => areKumikoColorsEqual(glyph.color, firstColor))
    ? firstColor
    : 'mixed'
}

export function FontOverviewScreen() {
  useHistoryShortcuts()
  const { t } = useTranslation()

  const [activePane, setActivePane] = useState<WorkspacePane>('center')
  const [overviewGridSizePx, setOverviewGridSizePx] = useState(() =>
    window.matchMedia('(max-width: 480px)').matches
      ? NARROW_OVERVIEW_GRID_SIZE_PX
      : DEFAULT_OVERVIEW_GRID_SIZE_PX
  )
  const [overviewGridSizeUnit, setOverviewGridSizeUnit] =
    useState<OverviewGridSizeUnit>('px')
  const [overviewGridSizeInput, setOverviewGridSizeInput] = useState(() =>
    formatOverviewGridSizeInput(overviewGridSizePx, 'px')
  )
  const [transitioningGlyphId, setTransitioningGlyphId] = useState<
    string | null
  >(null)
  const [glyphContextMenu, setGlyphContextMenu] = useState<{
    glyphIds: string[]
    insertAfterGlyphId: string
    x: number
    y: number
  } | null>(null)
  const [glyphClipboard, setGlyphClipboard] = useState<GlyphData[]>([])
  const currentSearchQuery = useStore((state) => state.currentSearchQuery)
  const overviewCustomFilters = useStore((state) => state.overviewCustomFilters)
  const overviewSearchOptions = useStore((state) => state.overviewSearchOptions)
  const setSearchQuery = useStore((state) => state.setSearchQuery)
  const setOverviewSearchOptions = useStore(
    (state) => state.setOverviewSearchOptions
  )
  const filteredGlyphList = useStore((state) => state.filteredGlyphList)
  const selectedGlyphId = useStore((state) => state.selectedGlyphId)
  const setEditorTextState = useStore((state) => state.setEditorTextState)
  const setWorkspaceView = useStore((state) => state.setWorkspaceView)
  const projectId = useStore((state) => state.projectId)
  const projectTitle = useStore((state) => state.projectTitle)
  const totalGlyphCount = useStore((state) =>
    state.fontData ? getGlyphMapIndex(state.fontData.glyphs).count : 0
  )
  const glyphEditTimes = useStore((state) => state.glyphEditTimes)
  const selectedSectionId = useStore((state) => state.overviewSectionId)
  const setOverviewSectionId = useStore((state) => state.setOverviewSectionId)
  const pasteGlyphCopies = useStore((state) => state.pasteGlyphCopies)
  const setGlyphColor = useStore((state) => state.setGlyphColor)
  const activeMasterId = useStore((state) => state.activeMasterId)
  const ensureGlyphGeometryLoaded = useGlyphGeometryLoader()

  const { closeProject, isClosingProject } = useCloseProjectWithDraftSave()
  const {
    activeSection,
    overviewGlyphs,
    sections,
    treeNodes,
    visibleSections,
  } = useOverviewSections({
    filteredGlyphList,
    glyphEditTimes,
    overviewCustomFilters,
    selectedSectionId,
    onSelectedSectionChange: setOverviewSectionId,
  })
  const {
    gridRef,
    handleGridRangeChange,
    handleGridStateChange,
    overviewGridState,
    resetGridState,
    savePendingGridState,
  } = useOverviewGridPersistence({ activeGlyphs: activeSection.glyphs })
  const {
    deleteGlyphIds,
    handleDeleteSelectedGlyphs,
    handleGlyphSelect,
    overviewSelectedGlyphIds,
    selectAddedGlyphs,
    selectedGlyphIdList,
    selectedGlyphIdSet,
    selectGlyphsWithAnchor,
  } = useOverviewSelection({
    activeGlyphs: activeSection.glyphs,
    selectedGlyphId,
  })

  const selectedGlyph =
    overviewGlyphs.find((glyph) => glyph.id === selectedGlyphId) ?? null
  const selectedActiveGlyphIds = useMemo(
    () =>
      activeSection.glyphs
        .map((glyph) => glyph.id)
        .filter((glyphId) => selectedGlyphIdSet.has(glyphId)),
    [activeSection.glyphs, selectedGlyphIdSet]
  )
  const glyphContextMenuColor = useStore((state) =>
    getSharedGlyphColor(
      glyphContextMenu?.glyphIds ?? [],
      state.fontData?.glyphs ?? {}
    )
  )
  const overviewGridZoom = useMemo(
    () => buildOverviewGridZoomLayout(overviewGridSizePx),
    [overviewGridSizePx]
  )
  const canZoomIn = overviewGridSizePx < MAX_OVERVIEW_GRID_SIZE_PX
  const canZoomOut = overviewGridSizePx > MIN_OVERVIEW_GRID_SIZE_PX
  const {
    addGlyphNames,
    addGlyphsFromInput,
    closeAddGlyphModal,
    glyphInputValue,
    isAddingGlyphs,
    openAddGlyphModal,
    setGlyphInputValue,
  } = useAddGlyphsFlow({
    onGlyphsAdded: selectAddedGlyphs,
  })

  useEffect(() => {
    if (consumeAddGlyphModalForNewProject(projectId)) {
      openAddGlyphModal()
    }
  }, [openAddGlyphModal, projectId])

  const getEditorTextForGlyphIds = useCallback((glyphIds: string[]) => {
    const glyphMap = useStore.getState().fontData?.glyphs ?? {}
    return glyphIds
      .map((glyphId) => getGlyphUnicodeChar(glyphMap[glyphId]) ?? '')
      .join('')
  }, [])

  const handleSectionSelect = (sectionId: string) => {
    setActivePane('center')
    if (sectionId === selectedSectionId) {
      return
    }

    resetGridState()
    setOverviewSectionId(sectionId)
    if (sectionId === 'all') {
      return
    }

    const targetSection = sections.find((section) => section.id === sectionId)
    if (!targetSection) {
      return
    }

    if (
      !selectedGlyph ||
      !targetSection.glyphs.some((glyph) => glyph.id === selectedGlyph.id)
    ) {
      const primaryGlyphId = targetSection.glyphs[0]?.id ?? null
      selectGlyphsWithAnchor(
        primaryGlyphId ? [primaryGlyphId] : [],
        primaryGlyphId
      )
    }
  }

  const applyOverviewGridSizePx = useCallback(
    (nextSizePx: number) => {
      const clampedSizePx = clampOverviewGridSizePx(nextSizePx)
      if (clampedSizePx !== overviewGridSizePx) {
        resetGridState()
        setOverviewGridSizePx(clampedSizePx)
      }
      return clampedSizePx
    },
    [overviewGridSizePx, resetGridState]
  )

  const handleOverviewGridSizeInputChange = useCallback((value: string) => {
    setOverviewGridSizeInput(value)
  }, [])

  useEffect(() => {
    const parsedInput = parseOverviewGridSizeInput(overviewGridSizeInput)
    if (parsedInput === null) {
      return
    }

    const timeoutId = window.setTimeout(() => {
      applyOverviewGridSizePx(
        overviewGridSizeUnitToPx(parsedInput.value, parsedInput.unit)
      )
      setOverviewGridSizeUnit(parsedInput.unit)
    }, OVERVIEW_GRID_SIZE_INPUT_DEBOUNCE_MS)

    return () => {
      window.clearTimeout(timeoutId)
    }
  }, [applyOverviewGridSizePx, overviewGridSizeInput])

  const handleOverviewGridSizeInputBlur = useCallback(() => {
    const parsedInput = parseOverviewGridSizeInput(overviewGridSizeInput)
    if (parsedInput === null) {
      setOverviewGridSizeInput(
        formatOverviewGridSizeInput(overviewGridSizePx, overviewGridSizeUnit)
      )
      return
    }

    const clampedSizePx = applyOverviewGridSizePx(
      overviewGridSizeUnitToPx(parsedInput.value, parsedInput.unit)
    )
    setOverviewGridSizeUnit(parsedInput.unit)
    setOverviewGridSizeInput(
      formatOverviewGridSizeInput(clampedSizePx, parsedInput.unit)
    )
  }, [
    applyOverviewGridSizePx,
    overviewGridSizeInput,
    overviewGridSizePx,
    overviewGridSizeUnit,
  ])

  const stepOverviewGridSize = useCallback(
    (direction: 1 | -1) => {
      const parsedInput = parseOverviewGridSizeInput(overviewGridSizeInput)
      const stepUnit = parsedInput?.unit ?? overviewGridSizeUnit
      const currentUnitValue =
        parsedInput?.value ??
        overviewGridSizePxToUnit(overviewGridSizePx, stepUnit)
      const nextUnitValue =
        currentUnitValue + OVERVIEW_GRID_SIZE_STEP_BY_UNIT[stepUnit] * direction
      const clampedSizePx = applyOverviewGridSizePx(
        overviewGridSizeUnitToPx(nextUnitValue, stepUnit)
      )
      setOverviewGridSizeUnit(stepUnit)
      setOverviewGridSizeInput(
        formatOverviewGridSizeInput(clampedSizePx, stepUnit)
      )
    },
    [
      applyOverviewGridSizePx,
      overviewGridSizeInput,
      overviewGridSizePx,
      overviewGridSizeUnit,
    ]
  )

  const handleOverviewZoomIn = useCallback(() => {
    stepOverviewGridSize(1)
  }, [stepOverviewGridSize])

  const handleOverviewZoomOut = useCallback(() => {
    stepOverviewGridSize(-1)
  }, [stepOverviewGridSize])

  const closeGlyphContextMenu = useCallback(() => {
    setGlyphContextMenu(null)
  }, [])

  const getContextActionGlyphIds = useCallback(
    (glyphId: string) => {
      if (!selectedGlyphIdSet.has(glyphId)) {
        return [glyphId]
      }

      return selectedActiveGlyphIds.length > 0
        ? selectedActiveGlyphIds
        : [glyphId]
    },
    [selectedActiveGlyphIds, selectedGlyphIdSet]
  )

  const handleOpenGlyphContextMenu = useCallback(
    (glyphId: string, event: MouseEvent) => {
      event.preventDefault()
      event.stopPropagation()

      const glyphIds = getContextActionGlyphIds(glyphId)
      if (!selectedGlyphIdSet.has(glyphId)) {
        selectGlyphsWithAnchor([glyphId], glyphId)
      }
      setGlyphContextMenu({
        glyphIds,
        insertAfterGlyphId: glyphId,
        x: event.clientX,
        y: event.clientY,
      })
    },
    [getContextActionGlyphIds, selectGlyphsWithAnchor, selectedGlyphIdSet]
  )

  const copyGlyphsToOverviewClipboard = useCallback(
    async (glyphIds: string[]) => {
      const uniqueGlyphIds = [...new Set(glyphIds)]
      if (uniqueGlyphIds.length === 0) {
        return
      }

      try {
        await ensureGlyphGeometryLoaded(uniqueGlyphIds)
        const latestGlyphMap = useStore.getState().fontData?.glyphs ?? {}
        const copiedGlyphs = uniqueGlyphIds
          .map((glyphId) => latestGlyphMap[glyphId])
          .filter((glyph): glyph is GlyphData => Boolean(glyph))
          .map((glyph) => structuredClone(glyph))
        setGlyphClipboard(copiedGlyphs)
        toaster.create({
          title: t('fontOverview.glyphContext.copiedToastTitle'),
          description: t('fontOverview.glyphContext.copiedToastDescription', {
            count: copiedGlyphs.length,
          }),
          type: 'success',
          duration: 1800,
          closable: true,
        })
      } catch (error) {
        console.warn('Copying overview glyphs failed.', error)
      }
    },
    [ensureGlyphGeometryLoaded, t]
  )

  const pasteOverviewClipboard = useCallback(
    (afterGlyphId?: string | null) => {
      if (glyphClipboard.length === 0) {
        return
      }

      const pastedGlyphIds = pasteGlyphCopies(glyphClipboard, { afterGlyphId })
      if (pastedGlyphIds.length > 0) {
        selectAddedGlyphs(pastedGlyphIds)
        toaster.create({
          title: t('fontOverview.glyphContext.pastedToastTitle'),
          description: t('fontOverview.glyphContext.pastedToastDescription', {
            count: pastedGlyphIds.length,
          }),
          type: 'success',
          duration: 2200,
          closable: true,
        })
      }
    },
    [glyphClipboard, pasteGlyphCopies, selectAddedGlyphs, t]
  )

  const handleCopyContextGlyphs = useCallback(async () => {
    const glyphIds = glyphContextMenu?.glyphIds ?? []
    if (glyphIds.length === 0) {
      closeGlyphContextMenu()
      return
    }

    await copyGlyphsToOverviewClipboard(glyphIds)
    closeGlyphContextMenu()
  }, [closeGlyphContextMenu, copyGlyphsToOverviewClipboard, glyphContextMenu])

  const handlePasteContextGlyphs = useCallback(() => {
    if (glyphClipboard.length === 0) {
      closeGlyphContextMenu()
      return
    }

    pasteOverviewClipboard(glyphContextMenu?.insertAfterGlyphId)
    closeGlyphContextMenu()
  }, [
    closeGlyphContextMenu,
    glyphClipboard,
    glyphContextMenu,
    pasteOverviewClipboard,
  ])

  const handleSetContextGlyphColor = useCallback(
    (color: KumikoColor | null) => {
      const glyphIds = glyphContextMenu?.glyphIds ?? []
      for (const glyphId of glyphIds) {
        setGlyphColor(glyphId, color)
      }
      closeGlyphContextMenu()
    },
    [closeGlyphContextMenu, glyphContextMenu, setGlyphColor]
  )

  const handleDeleteContextGlyphs = useCallback(() => {
    const glyphIds = glyphContextMenu?.glyphIds ?? []
    closeGlyphContextMenu()
    void deleteGlyphIds(glyphIds)
  }, [closeGlyphContextMenu, deleteGlyphIds, glyphContextMenu])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!event.metaKey && !event.ctrlKey) {
        return
      }
      if (shouldIgnoreGlobalShortcut(event.target)) {
        return
      }

      const key = event.key.toLowerCase()
      if (key !== 'c' && key !== 'v') {
        return
      }

      event.preventDefault()
      if (key === 'c') {
        const glyphIds =
          selectedActiveGlyphIds.length > 0
            ? selectedActiveGlyphIds
            : selectedGlyphId
              ? [selectedGlyphId]
              : []
        void copyGlyphsToOverviewClipboard(glyphIds)
        return
      }

      pasteOverviewClipboard(selectedActiveGlyphIds.at(-1) ?? selectedGlyphId)
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [
    copyGlyphsToOverviewClipboard,
    pasteOverviewClipboard,
    selectedActiveGlyphIds,
    selectedGlyphId,
  ])

  const handleEnterEditor = useCallback(
    async (glyphId: string) => {
      const { projectId } = useStore.getState()
      savePendingGridState()
      const selectedGlyphIds = new Set(overviewSelectedGlyphIds)
      if (selectedGlyphId) {
        selectedGlyphIds.add(selectedGlyphId)
      }

      const selectedEditorGlyphIds = activeSection.glyphs
        .map((glyph) => glyph.id)
        .filter((selectedGlyphId) => selectedGlyphIds.has(selectedGlyphId))
      const nextEditorGlyphIds = selectedGlyphIds.has(glyphId)
        ? selectedEditorGlyphIds
        : [glyphId]
      const activeGlyphIndex = Math.max(0, nextEditorGlyphIds.indexOf(glyphId))

      await ensureGlyphGeometryLoaded(nextEditorGlyphIds)
      setEditorTextState(
        getEditorTextForGlyphIds(nextEditorGlyphIds),
        nextEditorGlyphIds,
        activeGlyphIndex + 1,
        activeGlyphIndex
      )

      try {
        await preloadEditorLayout()
      } catch (error) {
        console.warn('Loading the editor failed.', error)
        toaster.create({
          title: t('screenError.editorTitle'),
          description: t('screenError.editorDescription'),
          type: 'error',
          duration: 8000,
          closable: true,
        })
        return
      }
      const current = useStore.getState()
      if (
        current.projectId !== projectId ||
        current.workspaceView !== 'overview'
      ) {
        return
      }

      // Store the preview's font-space Rect so the canvas uses the same
      // viewport region on first render, aligning the glyph with the SVG preview.
      const { fontData } = useStore.getState()
      const targetGlyph = fontData?.glyphs[glyphId]
      if (fontData && targetGlyph) {
        const preview = buildGlyphPreviewData(
          targetGlyph,
          fontData.glyphs,
          fontData.unitsPerEm ?? 1000,
          activeMasterId
        )
        setPendingEditorViewportRect(buildGlyphPreviewFontRect(preview))
      }

      if (!('startViewTransition' in document)) {
        setWorkspaceView('editor')
        return
      }

      flushSync(() => {
        setEditorViewTransitionLandingGlyphId(glyphId)
        setTransitioningGlyphId(glyphId)
      })
      const transition = (
        document as Document & { startViewTransition: (cb: () => void) => void }
      ).startViewTransition(() => {
        flushSync(() => {
          setTransitioningGlyphId(null)
          setWorkspaceView('editor')
        })
      })
      const land = () => setEditorViewTransitionLandingGlyphId(null)
      // It is refused while the page is hidden.
      void transition.ready.then(land, land)
    },
    [
      activeSection.glyphs,
      activeMasterId,
      getEditorTextForGlyphIds,
      overviewSelectedGlyphIds,
      savePendingGridState,
      selectedGlyphId,
      ensureGlyphGeometryLoaded,
      setEditorTextState,
      setWorkspaceView,
      t,
    ]
  )

  return (
    <>
      <WorkspaceLayout
        activePane={activePane}
        bg="background"
        leftWidth="280px"
        navigationLabel={t('workspaceLayout.navigation')}
        left={{
          content: (
            <OverviewSidebar
              currentSearchQuery={currentSearchQuery}
              overviewSearchOptions={overviewSearchOptions}
              projectTitle={projectTitle}
              selectedSectionId={selectedSectionId}
              isClosingProject={isClosingProject}
              totalGlyphCount={totalGlyphCount}
              treeNodes={treeNodes}
              visibleGlyphCount={overviewGlyphs.length}
              onCloseProject={closeProject}
              onSearchQueryChange={setSearchQuery}
              onSearchOptionsChange={setOverviewSearchOptions}
              onSectionSelect={handleSectionSelect}
              onSearchSubmit={() => setActivePane('center')}
            />
          ),
          icon: Search,
          label: t('workspaceLayout.overviewLeft'),
        }}
        center={{
          content: (
            <OverviewContent
              activeSection={activeSection}
              gridRef={gridRef}
              restoreSnapshot={overviewGridState}
              selectedGlyphIds={selectedGlyphIdSet}
              transitioningGlyphId={transitioningGlyphId}
              primaryGlyph={selectedGlyph}
              visibleSections={visibleSections}
              zoomLayout={overviewGridZoom}
              zoomSizeInputValue={overviewGridSizeInput}
              canZoomIn={canZoomIn}
              canZoomOut={canZoomOut}
              onEnterEditor={handleEnterEditor}
              onOpenGlyphContextMenu={handleOpenGlyphContextMenu}
              onOpenAddGlyphModal={openAddGlyphModal}
              onGridStateChange={handleGridStateChange}
              onZoomSizeInputBlur={handleOverviewGridSizeInputBlur}
              onZoomSizeInputChange={handleOverviewGridSizeInputChange}
              onZoomIn={handleOverviewZoomIn}
              onZoomOut={handleOverviewZoomOut}
              onLoadGlyphGeometry={ensureGlyphGeometryLoaded}
              onRangeChange={handleGridRangeChange}
              onSelectGlyph={handleGlyphSelect}
            />
          ),
          icon: ViewGrid,
          label: t('workspaceLayout.overviewCenter'),
        }}
        right={{
          content: (
            <OverviewRightPanel
              selectedGlyphIds={selectedGlyphIdList}
              onDeleteSelectedGlyphs={handleDeleteSelectedGlyphs}
              onEnterEditor={handleEnterEditor}
            />
          ),
          icon: InfoCircle,
          label: t('workspaceLayout.overviewRight'),
        }}
        onActivePaneChange={setActivePane}
      />

      <AddGlyphModal
        inputValue={glyphInputValue}
        isOpen={isAddingGlyphs}
        onClose={closeAddGlyphModal}
        onInputChange={setGlyphInputValue}
        onSubmitGlyphNames={addGlyphNames}
        onSubmitManualInput={() => void addGlyphsFromInput()}
      />
      {glyphContextMenu ? (
        <OverviewGlyphContextMenu
          canPaste={glyphClipboard.length > 0}
          position={{ x: glyphContextMenu.x, y: glyphContextMenu.y }}
          selectedColor={glyphContextMenuColor}
          onClose={closeGlyphContextMenu}
          onCopy={() => void handleCopyContextGlyphs()}
          onDelete={handleDeleteContextGlyphs}
          onPaste={handlePasteContextGlyphs}
          onSetColor={handleSetContextGlyphColor}
        />
      ) : null}
    </>
  )
}
