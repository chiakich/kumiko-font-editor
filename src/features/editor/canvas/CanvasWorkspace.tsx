import { Box } from '@chakra-ui/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CanvasController,
  SceneView,
  VisualizationLayer,
  visualizationLayerDefinitions,
  type SceneModel,
} from '@/sceneView'
import { getClickSlop, SceneController } from '@/features/editor/tools'
import {
  DEFAULT_BRUSH_SETTINGS,
  normalizeBrushSettings,
  type BrushSettings,
} from '@/features/editor/tools/vectorBrush'
import { getGlyphLayer, isOnCurveNode } from '@/domain'
import { useStableCallback } from '@/hooks/useStableCallback'
import { useStore, useTemporalStore } from '@/store'
import { stepHistory } from '@/features/common/stepHistory'
import { CanvasContextMenu } from '@/features/editor/canvas/workspace/components/CanvasContextMenu'
import { CanvasWorkspaceOverlay } from '@/features/editor/canvas/workspace/components/CanvasWorkspaceOverlay'
import { CanvasResizeOptions } from '@/features/editor/resize/StrokeWeightSwitch'
import { findLockedContour } from '@/features/editor/locks/findLockedContour'
import {
  CanvasTopBars,
  EditOnlyButton,
  LockNotice,
} from '@/features/editor/locks/LockBar'
import { useCanIsolate } from '@/features/editor/locks/useCanIsolate'
import { useContourLocking } from '@/features/editor/locks/useContourLocking'
import { useLockMenu } from '@/features/editor/locks/useLockMenu'
import { findContourAt } from '@/features/editor/wholeShapes/findContourAt'
import {
  DuplicateButton,
  TakeTouchedButton,
} from '@/features/editor/wholeShapes/ShapeButtons'
import { useHasWholeShapes } from '@/features/editor/wholeShapes/shapeCommands'
import { useCanTakeTouched } from '@/features/editor/wholeShapes/touchedMarquee'
import { usePartMenu } from '@/features/editor/wholeShapes/usePartMenu'
import { useShapeMenu } from '@/features/editor/wholeShapes/useShapeMenu'
import { useLiveOutlineSource } from '@/features/editor/proof/liveOutline'
import { StrokeOptions } from '@/features/editor/strokes/StrokeOptions'
import { useStrokeWorkspace } from '@/features/editor/strokes/useStrokeWorkspace'
import { HiddenTextInput } from '@/features/editor/canvas/workspace/components/HiddenTextInput'
import {
  buildPositionedGlyphs,
  getGlyphFrameAtPoint,
  type LayerGeometryCacheEntry,
} from '@/features/editor/canvas/workspace/layout/positionedGlyphs'
import { useCanvasTextInput } from '@/features/editor/canvas/workspace/hooks/useCanvasTextInput'
import type { ToolId } from '@/features/editor/canvas/workspace/types'
import { useCanvasClipboard } from '@/features/editor/canvas/hooks/useCanvasClipboard'
import { useCanvasKeyboardShortcuts } from '@/features/editor/canvas/hooks/useCanvasKeyboardShortcuts'
import { useReferenceFontRestoration } from '@/features/editor/canvas/workspace/hooks/useReferenceFontRestoration'
import { useCanvasLongPress } from '@/features/editor/canvas/hooks/useCanvasLongPress'
import { CanvasComments } from '@/features/editor/comments/CanvasComments'
import { useCanvasComments } from '@/features/editor/comments/useCanvasComments'
import { CanvasOutlineMarks } from '@/features/editor/outlineMarks/CanvasOutlineMarks'
import { useCanvasOutlineMarks } from '@/features/editor/outlineMarks/useCanvasOutlineMarks'
import { useCanvasGuidelines } from '@/features/editor/canvas/hooks/useCanvasGuidelines'
import { CanvasTracingImage } from '@/features/editor/tracingImage/CanvasTracingImage'
import {
  finishAdjusting,
  moveTracingImage,
} from '@/features/editor/tracingImage/tracingImageStore'
import { useCanvasTracingImage } from '@/features/editor/tracingImage/useCanvasTracingImage'
import { CompareBar } from '@/features/editor/compare/CompareBar'
import { useComparison } from '@/features/editor/compare/useComparison'
import { useCanvasSceneModelSync } from '@/features/editor/canvas/workspace/hooks/useCanvasSceneModelSync'
import { useOverviewSections } from '@/features/common/overviewSections/useOverviewSections'
import { isInterpolatedGlyphLocation } from '@/font/designspaceLocation'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import { getGlyphDisplayCharacter } from '@/lib/glyph/glyphOverview'
import { loadProjectGlyphGeometryClosure } from '@/lib/project/projectRepository'
import { ColumnStrip } from '@/features/editor/vertical/ColumnStrip'
import {
  useColumnViewport,
  useLineGlyphIds,
} from '@/features/editor/vertical/useColumn'
import { openInColumn } from '@/features/editor/vertical/writingDirection'
import { useIsSetInColumns } from '@/lib/preferences/writingDirection'
import type { GlyphData } from '@/domain'

export function CanvasWorkspace() {
  const { i18n } = useTranslation()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const canvasControllerRef = useRef<CanvasController | null>(null)
  const sceneControllerRef = useRef<SceneController | null>(null)
  const sceneViewRef = useRef<SceneView | null>(null)
  const temporaryToolRef = useRef<ToolId | null>(null)
  const pressPointRef = useRef<{
    x: number
    y: number
    slop: number
  } | null>(null)
  const hiddenTextInputRef = useRef<HTMLTextAreaElement | null>(null)
  const didCenterInitialGlyphRef = useRef(false)
  const editorGeometryLoadRef = useRef(new Map<string, Promise<GlyphData[]>>())
  const layerGeometryCache = useMemo(
    () => new Map<string, LayerGeometryCacheEntry>(),
    []
  )
  const [activeToolId, setActiveToolId] = useState<ToolId>('pointer')
  const [brushSettings, setBrushSettings] = useState<BrushSettings>(
    DEFAULT_BRUSH_SETTINGS
  )
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 })
  const [contextMenu, setContextMenu] = useState<{
    x: number
    y: number
    lockedPathId: string | null
    pathId: string | null
  } | null>(null)

  const fontData = useStore((state) => state.fontData)
  const componentGhostPaths = useStore((state) => state.componentGhostPaths)
  const partReplacementPreview = useStore(
    (state) => state.partReplacementPreview
  )
  const outlinePreview = useStore((state) => state.outlinePreview)
  const componentTargetRect = useStore((state) => state.componentTargetRect)
  const selectedGlyphId = useStore((state) => state.selectedGlyphId)
  const filteredGlyphList = useStore((state) => state.filteredGlyphList)
  const glyphEditTimes = useStore((state) => state.glyphEditTimes)
  const overviewCustomFilters = useStore((state) => state.overviewCustomFilters)
  const overviewSectionId = useStore((state) => state.overviewSectionId)
  const editorGlyphIds = useStore((state) => state.editorGlyphIds)
  const editorText = useStore((state) => state.editorText)
  const editorTextCursorIndex = useStore((state) => state.editorTextCursorIndex)
  const editorActiveGlyphIndex = useStore(
    (state) => state.editorActiveGlyphIndex
  )
  const activeMasterId = useStore((state) => state.activeMasterId)
  const selectedLayerId = useStore((state) => state.selectedLayerId)
  const editLocation = useStore((state) => state.editLocation)
  const isDesignspaceScrubbing = useStore(
    (state) => state.isDesignspaceScrubbing
  )
  const selectedNodeIds = useStore((state) => state.selectedNodeIds)
  const selectedSegment = useStore((state) => state.selectedSegment)
  const clearPreviewGlyphMetrics = useStore(
    (state) => state.clearPreviewGlyphMetrics
  )
  const viewport = useStore((state) => state.viewport)
  const setSelectedNodeIds = useStore((state) => state.setSelectedNodeIds)
  const setSelectedSegment = useStore((state) => state.setSelectedSegment)
  const setEditorTextCursorIndex = useStore(
    (state) => state.setEditorTextCursorIndex
  )
  const setEditorActiveGlyphIndex = useStore(
    (state) => state.setEditorActiveGlyphIndex
  )
  const setEditorTextState = useStore((state) => state.setEditorTextState)
  const setOverviewSectionId = useStore((state) => state.setOverviewSectionId)
  const updateViewport = useStore((state) => state.updateViewport)
  const deleteSelectedNodes = useStore((state) => state.deleteSelectedNodes)
  const deleteSelectedNodesKeepingShape = useStore(
    (state) => state.deleteSelectedNodesKeepingShape
  )
  const convertLineSegmentToCurve = useStore(
    (state) => state.convertLineSegmentToCurve
  )
  const reconnectSelectedNodes = useStore(
    (state) => state.reconnectSelectedNodes
  )
  const reversePaths = useStore((state) => state.reversePaths)
  const setStartPoint = useStore((state) => state.setStartPoint)
  const referenceFontName = useStore((state) => state.referenceFontName)
  const referenceFontVisible = useStore((state) => state.referenceFontVisible)
  const referenceFontChar = useStore((state) => state.referenceFontChar)
  const referenceFontColor = useStore((state) => state.referenceFontColor)
  const referenceFontOpacity = useStore((state) => state.referenceFontOpacity)
  const projectId = useStore((state) => state.projectId)
  const hydrateGlyphGeometry = useStore((state) => state.hydrateGlyphGeometry)
  const isInColumn = useIsSetInColumns(projectId)
  const lineGlyphIds = useLineGlyphIds(fontData, editorGlyphIds, isInColumn)
  const setReferenceFontName = useStore((state) => state.setReferenceFontName)
  const setReferenceFontVisible = useStore(
    (state) => state.setReferenceFontVisible
  )
  const setReferenceFontChar = useStore((state) => state.setReferenceFontChar)
  const clearReferenceFontResidual = useStore(
    (state) => state.clearReferenceFontResidual
  )
  const addGlyphs = useStore((state) => state.addGlyphs)
  const visibleBackdropLayerIds = useStore(
    (state) => state.visibleBackdropLayerIds
  )
  const hideActiveLayer = useStore((state) => state.hideActiveLayer)
  const showGuidelines = useStore((state) => state.showGuidelines)
  const updateNodePositions = useStore((state) => state.updateNodePositions)
  const activeEditorGlyphId =
    editorGlyphIds[editorActiveGlyphIndex] ?? selectedGlyphId ?? null
  const activeEditorGlyph = activeEditorGlyphId
    ? (fontData?.glyphs[activeEditorGlyphId] ?? null)
    : null
  const { activeSection: activeOverviewSection } = useOverviewSections({
    filteredGlyphList,
    glyphEditTimes,
    overviewCustomFilters,
    selectedSectionId: overviewSectionId,
    onSelectedSectionChange: setOverviewSectionId,
  })
  const isInterpolatedPreview = useMemo(
    () =>
      isInterpolatedGlyphLocation(fontData, activeEditorGlyph, editLocation),
    [activeEditorGlyph, editLocation, fontData]
  )
  const isReadOnlyPreview = isDesignspaceScrubbing || isInterpolatedPreview

  const pastStatesLength = useTemporalStore((state) => state.pastStates.length)
  const futureStatesLength = useTemporalStore(
    (state) => state.futureStates.length
  )

  // Previous and next glyph read the overview list, so it must not keep a glyph
  // that undo removed.
  const applyHistory = useCallback((step: 'undo' | 'redo') => {
    // The end of a drag writes positions of the outline that it began on.
    if (sceneControllerRef.current?.isDragging) {
      return
    }
    stepHistory(step)
  }, [])
  const handleUndo = useCallback(() => applyHistory('undo'), [applyHistory])
  const handleRedo = useCallback(() => applyHistory('redo'), [applyHistory])

  const { copySelection, cutSelection, pasteSelection } = useCanvasClipboard({
    activeEditorGlyphId,
    deleteSelectedNodes,
    fontData,
    selectedNodeIds,
    selectedSegment,
    setSelectedNodeIds,
  })

  const requestCanvasUpdate = useCallback(() => {
    canvasControllerRef.current?.requestUpdate()
  }, [])

  // Keeps the selection, which is also where the pen goes on drawing.
  const switchTool = useCallback((toolId: ToolId) => {
    if (toolId !== 'text') {
      hiddenTextInputRef.current?.blur()
    }
    sceneControllerRef.current?.setActiveTool(toolId)
    setActiveToolId(toolId)
  }, [])

  const handleToolSelect = useCallback(
    (toolId: ToolId) => {
      if (toolId !== 'tracing') {
        finishAdjusting()
      }
      temporaryToolRef.current = null
      const wasDrawingStrokes =
        sceneControllerRef.current?.activeToolIdentifier === 'stroke'
      switchTool(toolId)
      // The stroke just drawn is the one to change.
      if (wasDrawingStrokes && toolId === 'pointer') return
      setSelectedNodeIds([])
      setSelectedSegment(null)
    },
    [setSelectedNodeIds, setSelectedSegment, switchTool]
  )

  const handleBrushSettingsChange = useCallback(
    (settings: Partial<BrushSettings>) => {
      setBrushSettings((previous) => {
        const next = normalizeBrushSettings({ ...previous, ...settings })
        sceneControllerRef.current?.setBrushSettings(next)
        return next
      })
    },
    []
  )

  const adjacentOverviewGlyphs = useMemo(() => {
    const activeIndex = activeOverviewSection.glyphs.findIndex(
      (glyph) => glyph.id === activeEditorGlyphId
    )
    if (activeIndex < 0) {
      return { next: null, previous: null }
    }

    return {
      previous: activeOverviewSection.glyphs[activeIndex - 1] ?? null,
      next: activeOverviewSection.glyphs[activeIndex + 1] ?? null,
    }
  }, [activeEditorGlyphId, activeOverviewSection.glyphs])

  const selectAdjacentGlyph = useCallback(
    (glyphId: string | null) => {
      if (!glyphId) {
        return
      }
      const glyph = fontData?.glyphs[glyphId]
      setEditorTextState(
        glyph ? (getGlyphDisplayCharacter(glyph) ?? '') : '',
        [glyphId],
        1,
        0
      )
    },
    [fontData, setEditorTextState]
  )
  const selectNextGlyph = useStableCallback(() =>
    selectAdjacentGlyph(adjacentOverviewGlyphs.next?.id ?? null)
  )
  const selectPreviousGlyph = useStableCallback(() =>
    selectAdjacentGlyph(adjacentOverviewGlyphs.previous?.id ?? null)
  )

  const positionedGlyphs = useMemo(
    () =>
      buildPositionedGlyphs({
        activeMasterId,
        activeToolId,
        editorActiveGlyphIndex,
        editorGlyphIds,
        editLocation,
        fontData,
        outlinePreview,
        selectedLayerId,
        layerGeometryCache,
        showGuidelines,
        isInColumn,
      }),
    [
      activeMasterId,
      activeToolId,
      editLocation,
      editorActiveGlyphIndex,
      editorGlyphIds,
      fontData,
      isInColumn,
      layerGeometryCache,
      outlinePreview,
      selectedLayerId,
      showGuidelines,
    ]
  )

  useEffect(() => {
    if (!isReadOnlyPreview) {
      return
    }
    setSelectedNodeIds([])
    setSelectedSegment(null)
  }, [isReadOnlyPreview, setSelectedNodeIds, setSelectedSegment])

  const {
    compositionOverlayStyle,
    compositionText,
    getCursorX,
    handleTextInputChange,
    handleTextInputCompositionEnd,
    handleTextInputCompositionStart,
    handleTextInputCompositionUpdate,
    handleTextInputKeyDown,
    handleTextInputSelect,
    textInputValue,
  } = useCanvasTextInput({
    activeToolId,
    addGlyphs,
    canvasSize,
    editorGlyphIds,
    editorText,
    editorTextCursorIndex,
    fontData,
    inputRef: hiddenTextInputRef,
    isInColumn,
    positionedGlyphs,
    setEditorActiveGlyphIndex,
    setEditorTextCursorIndex,
    setEditorTextState,
    viewport,
  })

  const openGlyphAt = useCallback(
    (index: number, shownGlyphId: string) => {
      if (isInColumn) {
        openInColumn(index, shownGlyphId)
      } else {
        setEditorActiveGlyphIndex(index)
      }
    },
    [isInColumn, setEditorActiveGlyphIndex]
  )

  const positionedGlyph = useMemo(
    () =>
      positionedGlyphs[editorActiveGlyphIndex] ??
      positionedGlyphs.find((glyph) => glyph.glyphId === selectedGlyphId),
    [editorActiveGlyphIndex, positionedGlyphs, selectedGlyphId]
  )

  const getPreviousPenSelection = useCallback(() => {
    if (
      activeToolId !== 'pen' ||
      !fontData ||
      !activeEditorGlyphId ||
      selectedNodeIds.length !== 1
    ) {
      return null
    }

    const [pathId, nodeId] = selectedNodeIds[0].split(':')
    const path = getGlyphLayer(
      fontData.glyphs[activeEditorGlyphId],
      null
    )?.paths.find((candidate) => candidate.id === pathId)
    if (!path) {
      return null
    }

    // The handles of the deleted point go with it.
    const currentIndex = path.nodes.findIndex((node) => node.id === nodeId)
    if (currentIndex < 0) {
      return null
    }
    const previous =
      currentIndex > 0 || path.closed
        ? path.nodes.slice(0, currentIndex).findLast(isOnCurveNode)
        : path.nodes.slice(1).find(isOnCurveNode)
    return previous ? `${pathId}:${previous.id}` : null
  }, [activeEditorGlyphId, activeToolId, fontData, selectedNodeIds])

  const resolveGlyphFrameAtPoint = useCallback(
    (point: { x: number; y: number }) =>
      getGlyphFrameAtPoint(point, positionedGlyphs, fontData),
    [fontData, positionedGlyphs]
  )

  useEffect(() => {
    if (!canvasRef.current || canvasControllerRef.current) {
      return
    }

    const canvas = canvasRef.current
    const controller = new CanvasController(canvas)
    canvasControllerRef.current = controller

    const layers = visualizationLayerDefinitions.map(
      (definition) => new VisualizationLayer(definition)
    )
    const sceneView = new SceneView(layers)
    sceneViewRef.current = sceneView
    controller.sceneView = sceneView

    const sceneModel: SceneModel = {
      glyph: undefined,
      glyphs: [],
      selection: new Set(),
      hoverSelection: new Set(),
      canEdit: true,
    }

    controller.sceneModel = sceneModel

    const sceneController = new SceneController({
      canvasController: controller,
      model: sceneModel,
      onSelectionChange: (selection) => {
        const pointRefs = sceneController.sceneModel.glyph?.pointRefs ?? []
        const nodeIds: string[] = []
        for (const item of selection) {
          const match = item.match(/^point\/(\d+)$/)
          if (!match) {
            continue
          }
          const nodeIndex = Number.parseInt(match[1], 10)
          const pointRef = pointRefs[nodeIndex]
          if (pointRef) {
            nodeIds.push(`${pointRef.pathId}:${pointRef.nodeId}`)
          }
        }
        setSelectedNodeIds(nodeIds)
        if (nodeIds.length > 0) {
          setSelectedSegment(null)
        }
      },
      onSelectedPathHitChange: (pathHit) => {
        const pointRefs = sceneController.sceneModel.glyph?.pointRefs ?? []
        if (!pathHit || pathHit.segment.pointIndices.length < 2) {
          setSelectedSegment(null)
          return
        }

        const [startIndex, endIndex] = pathHit.segment.pointIndices
        const startRef = pointRefs[startIndex]
        const endRef = pointRefs[endIndex]
        if (!startRef || !endRef || startRef.pathId !== endRef.pathId) {
          setSelectedSegment(null)
          return
        }

        setSelectedSegment({
          pathId: startRef.pathId,
          startNodeId: startRef.nodeId,
          endNodeId: endRef.nodeId,
          type: pathHit.segment.type ?? 'line',
        })
      },
      onSelectGuideline: (guide) => {
        const glyphId = sceneController.sceneModel.glyph?.glyphId
        useStore
          .getState()
          .selectGuideline(guide && glyphId ? { ...guide, glyphId } : null)
      },
      onMoveGuideline: (glyphId, guide, place) =>
        useStore.getState().updateGuideline(glyphId, guide, place),
      onMoveTracingImage: moveTracingImage,
      onUpdateNodePosition: (glyphId, pathId, nodeId, newPos) => {
        useStore.getState().updateNodePosition(glyphId, pathId, nodeId, newPos)
      },
      onCommitNodePositions: (glyphId, updates) => {
        useStore.getState().updateNodePositions(glyphId, updates)
      },
      onUpdateNodeType: (glyphId, pathId, nodeId, type) => {
        useStore.getState().updateNodeType(glyphId, pathId, nodeId, type)
      },
      onPreviewGlyphMetrics: (glyphId, metrics) => {
        useStore.getState().setPreviewGlyphMetrics(glyphId, metrics)
      },
      onClearPreviewGlyphMetrics: (glyphId) => {
        useStore.getState().clearPreviewGlyphMetrics(glyphId)
      },
    })

    sceneControllerRef.current = sceneController

    controller.onViewportChange = (vp) => {
      setCanvasSize({
        width: controller.canvasWidth,
        height: controller.canvasHeight,
      })
      updateViewport(vp.zoom, vp.pan.x, vp.pan.y)
    }

    // Restore the persisted viewport once; afterwards the controller owns
    // viewport state and the store only mirrors it for persistence/overlays.
    controller.setViewport(useStore.getState().viewport)

    setCanvasSize({
      width: controller.canvasWidth,
      height: controller.canvasHeight,
    })
    controller.draw()

    return () => {
      controller.onViewportChange = null
      sceneController.destroy()
      controller.destroy()
      canvasControllerRef.current = null
      sceneControllerRef.current = null
      sceneViewRef.current = null
    }
  }, [setSelectedNodeIds, setSelectedSegment, updateViewport])

  useEffect(() => {
    if (!selectedGlyphId) {
      clearPreviewGlyphMetrics()
    }
  }, [clearPreviewGlyphMetrics, selectedGlyphId])

  useReferenceFontRestoration({
    projectId,
    referenceFontLocale: i18n.resolvedLanguage ?? i18n.language,
    clearReferenceFontResidual,
    setReferenceFontChar,
    setReferenceFontName,
    setReferenceFontVisible,
  })

  useEffect(() => {
    if (!projectId || lineGlyphIds.length === 0) {
      return
    }

    const currentGlyphs = useStore.getState().fontData?.glyphs ?? {}
    const missingGlyphIds = [...new Set(lineGlyphIds)]
      .filter((glyphId) => {
        const glyph = currentGlyphs[glyphId]
        return glyph && !isGlyphGeometryLoaded(glyph)
      })
      .filter((glyphId) => !editorGeometryLoadRef.current.has(glyphId))
    if (missingGlyphIds.length === 0) {
      return
    }

    const loadedGlyphIds = Object.values(currentGlyphs)
      .filter(isGlyphGeometryLoaded)
      .map((glyph) => glyph.id)
    const loadPromise = loadProjectGlyphGeometryClosure(
      projectId,
      missingGlyphIds,
      { loadedGlyphIds }
    ).finally(() => {
      for (const glyphId of missingGlyphIds) {
        editorGeometryLoadRef.current.delete(glyphId)
      }
    })

    for (const glyphId of missingGlyphIds) {
      editorGeometryLoadRef.current.set(glyphId, loadPromise)
    }
    void loadPromise.then((loadedGlyphs) => {
      if (useStore.getState().projectId === projectId) {
        hydrateGlyphGeometry(loadedGlyphs, { geometryOnly: true })
      }
    })
  }, [hydrateGlyphGeometry, lineGlyphIds, projectId])

  useColumnViewport({
    fontData,
    canvasControllerRef,
    isInColumn,
    activeIndex: editorActiveGlyphIndex,
    activeGlyphId: activeEditorGlyphId,
    cursorIndex: activeToolId === 'text' ? editorTextCursorIndex : null,
    positionedGlyph,
    positionedGlyphs,
  })
  const { settleTool } = useCanvasTracingImage({
    projectId,
    glyphId: activeEditorGlyphId,
    activeToolId,
    onSelectTool: handleToolSelect,
    sceneControllerRef,
    temporaryToolRef,
  })
  const comments = useCanvasComments({
    glyphId: activeEditorGlyphId,
    activeToolId,
    canAdd: !isReadOnlyPreview,
    canvasRef,
    canvasSize,
    origin: positionedGlyph,
    sceneControllerRef,
    viewport,
    onSwitchTool: switchTool,
    settleTool,
  })
  const { handlePress: pressComment, handleClick: clickComment } = comments
  const outlineMarks = useCanvasOutlineMarks({
    glyphId: activeEditorGlyphId,
    activeToolId,
    canvasRef,
    canvasSize,
    comments,
    origin: positionedGlyph,
    sceneControllerRef,
    viewport,
  })
  const { handlePress: pressMark, handleClick: clickMark } = outlineMarks
  useCanvasLongPress({
    canvasRef,
    isEnabled: activeToolId === 'pointer' || activeToolId === 'hand',
    sceneControllerRef,
  })
  useCanvasGuidelines({
    glyphId: activeEditorGlyphId,
    activeToolId,
    onSelectTool: handleToolSelect,
    sceneControllerRef,
  })
  useStrokeWorkspace(activeEditorGlyphId, activeToolId, sceneControllerRef)
  const comparison = useComparison(activeEditorGlyphId, sceneControllerRef)
  const { handleLockKey } = useContourLocking({
    glyph: activeEditorGlyph,
    toolId: activeToolId,
    canEdit: !isReadOnlyPreview,
    sceneControllerRef,
  })
  const lockMenu = useLockMenu(
    activeEditorGlyph,
    contextMenu !== null,
    contextMenu?.lockedPathId ?? null
  )
  const canIsolate = useCanIsolate(activeEditorGlyph)
  const canDuplicate = useHasWholeShapes(activeEditorGlyph)
  const canTakeTouched = useCanTakeTouched(activeEditorGlyph)
  const shapeMenu = useShapeMenu(activeEditorGlyph, canDuplicate)
  const partMenu = usePartMenu(
    activeEditorGlyph,
    contextMenu !== null && activeToolId === 'pointer',
    contextMenu?.pathId ?? null
  )
  useLiveOutlineSource(sceneControllerRef)
  useCanvasSceneModelSync({
    activeEditorGlyphId,
    activeToolId,
    canvasControllerRef,
    canvasSize,
    componentGhostPaths,
    partReplacementPreview,
    componentTargetRect,
    didCenterInitialGlyphRef,
    editorTextCursorIndex,
    fontData,
    getCursorX,
    hideActiveLayer,
    canEdit: !isReadOnlyPreview,
    positionedGlyph,
    positionedGlyphs,
    referenceFontChar,
    referenceFontColor,
    referenceFontName,
    referenceFontOpacity,
    // Two characters of two fonts at once cannot be told apart.
    referenceFontVisible: referenceFontVisible && !comparison.isShown,
    sceneControllerRef,
    selectedNodeIds,
    visibleBackdropLayerIds,
  })

  useEffect(() => {
    const canvas = canvasRef.current
    const controller = canvasControllerRef.current
    if (!canvas || !controller) {
      return
    }

    const handlePointerDown = (event: PointerEvent) => {
      pressComment(event)
      pressMark(event)
      pressPointRef.current = {
        x: event.pageX,
        y: event.pageY,
        // Placing the text cursor is no drag, however the hand moves.
        slop: activeToolId === 'text' ? Infinity : getClickSlop(event),
      }
    }

    const handleCanvasClick = (event: MouseEvent) => {
      const press = pressPointRef.current
      pressPointRef.current = null
      // Browsers send a click after a drag as well.
      if (
        press &&
        Math.hypot(event.pageX - press.x, event.pageY - press.y) > press.slop
      ) {
        return
      }
      if (clickComment(event) || clickMark()) {
        return
      }
      const localPoint = controller.localPoint({
        x: event.pageX,
        y: event.pageY,
      })
      const hit = resolveGlyphFrameAtPoint(localPoint)
      if (!hit?.glyphId) {
        return
      }

      if (activeToolId === 'text') {
        event.preventDefault()
        event.stopPropagation()
        const isBefore =
          'yMin' in hit
            ? localPoint.y > (hit.yMin + hit.yMax) / 2
            : localPoint.x < (hit.xMin + hit.xMax) / 2
        const cursorIndex = isBefore ? hit.glyphIndex : hit.glyphCursorEndIndex
        setEditorActiveGlyphIndex(
          Math.max(0, Math.min(cursorIndex - 1, editorGlyphIds.length - 1))
        )
        setEditorTextCursorIndex(
          Math.max(0, Math.min(cursorIndex, editorGlyphIds.length))
        )
        hiddenTextInputRef.current?.focus()
        return
      }

      if (hit.glyphId !== activeEditorGlyphId) {
        event.preventDefault()
        event.stopPropagation()
        openGlyphAt(hit.glyphIndex, hit.glyphId)
      }
    }

    const handleCanvasDoubleClick = (event: MouseEvent) => {
      const localPoint = controller.localPoint({
        x: event.pageX,
        y: event.pageY,
      })
      const hit = resolveGlyphFrameAtPoint(localPoint)
      if (!hit?.glyphId) {
        return
      }

      event.preventDefault()
      event.stopPropagation()
      if (hit.glyphId !== activeEditorGlyphId) {
        openGlyphAt(hit.glyphIndex, hit.glyphId)
      }
      if (activeToolId === 'text') {
        handleToolSelect('pointer')
      }
    }

    canvas.addEventListener('pointerdown', handlePointerDown, true)
    canvas.addEventListener('click', handleCanvasClick)
    canvas.addEventListener('dblclick', handleCanvasDoubleClick)
    return () => {
      canvas.removeEventListener('pointerdown', handlePointerDown, true)
      canvas.removeEventListener('click', handleCanvasClick)
      canvas.removeEventListener('dblclick', handleCanvasDoubleClick)
    }
  }, [
    activeEditorGlyphId,
    activeToolId,
    clickComment,
    clickMark,
    editorGlyphIds.length,
    handleToolSelect,
    openGlyphAt,
    pressComment,
    pressMark,
    resolveGlyphFrameAtPoint,
    setEditorActiveGlyphIndex,
    setEditorTextCursorIndex,
  ])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) {
      return
    }

    const handleCanvasContextMenu = (event: MouseEvent) => {
      if (
        activeToolId === 'text' ||
        activeToolId === 'tracing' ||
        !activeEditorGlyphId ||
        isReadOnlyPreview
      ) {
        setContextMenu(null)
        return
      }

      event.preventDefault()
      event.stopPropagation()
      const rect =
        canvas.parentElement?.getBoundingClientRect() ??
        canvas.getBoundingClientRect()
      setContextMenu({
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
        lockedPathId:
          sceneControllerRef.current &&
          findLockedContour(sceneControllerRef.current, event),
        pathId:
          sceneControllerRef.current &&
          findContourAt(sceneControllerRef.current, event),
      })
    }

    const closeContextMenu = () => setContextMenu(null)

    canvas.addEventListener('contextmenu', handleCanvasContextMenu)
    window.addEventListener('click', closeContextMenu)
    return () => {
      canvas.removeEventListener('contextmenu', handleCanvasContextMenu)
      window.removeEventListener('click', closeContextMenu)
    }
  }, [activeEditorGlyphId, activeToolId, isReadOnlyPreview])

  useCanvasKeyboardShortcuts({
    activeEditorGlyphId,
    activeToolId,
    canEdit: !isReadOnlyPreview,
    canvasRef,
    deleteSelectedNodes: deleteSelectedNodesKeepingShape,
    deleteSelectedNodesPlainly: deleteSelectedNodes,
    fontData,
    getPreviousPenSelection,
    isCommentInFrontRef: comments.isInFront,
    onCloseMenu: contextMenu ? () => setContextMenu(null) : undefined,
    onCopySelection: copySelection,
    onCutSelection: cutSelection,
    onLockKey: handleLockKey,
    onPasteSelection: pasteSelection,
    onRedo: handleRedo,
    onSelectTool: handleToolSelect,
    onSwitchTool: switchTool,
    onUndo: handleUndo,
    selectedNodeIds,
    setSelectedNodeIds,
    setSelectedSegment,
    temporaryToolRef,
    updateNodePositions,
  })

  return (
    <Box position="relative" w="100%" h="100%" bg="white" overflow="hidden">
      <canvas
        ref={canvasRef}
        data-editor-canvas="true"
        style={{
          width: '100%',
          height: '100%',
          display: 'block',
          cursor: 'default',
          touchAction: 'none',
        }}
      />

      {contextMenu && (
        <CanvasContextMenu
          activeEditorGlyphId={activeEditorGlyphId}
          copySelection={copySelection}
          convertLineSegmentToCurve={convertLineSegmentToCurve}
          cutSelection={cutSelection}
          fontData={fontData}
          lockItems={lockMenu}
          shapeItems={shapeMenu}
          partItems={partMenu}
          pasteSelection={pasteSelection}
          position={contextMenu}
          reconnectSelectedNodes={reconnectSelectedNodes}
          reversePaths={reversePaths}
          setStartPoint={setStartPoint}
          selectedNodeIds={selectedNodeIds}
          selectedSegment={selectedSegment}
          onAddComment={() => comments.addAt(contextMenu)}
          onClose={() => setContextMenu(null)}
          onRequestCanvasUpdate={requestCanvasUpdate}
        />
      )}

      <HiddenTextInput
        activeToolId={activeToolId}
        compositionOverlayStyle={compositionOverlayStyle}
        compositionText={compositionText}
        inputRef={hiddenTextInputRef}
        textInputValue={textInputValue}
        onChange={handleTextInputChange}
        onCompositionEnd={handleTextInputCompositionEnd}
        onCompositionStart={handleTextInputCompositionStart}
        onCompositionUpdate={handleTextInputCompositionUpdate}
        onKeyDown={handleTextInputKeyDown}
        onSelect={handleTextInputSelect}
      />

      {activeEditorGlyph &&
      !isReadOnlyPreview &&
      !comments.isPlacing &&
      activeToolId !== 'text' &&
      activeToolId !== 'tracing' ? (
        <CanvasTopBars>
          <LockNotice glyph={activeEditorGlyph} />
          {activeToolId === 'pointer' ? (
            <CanvasResizeOptions glyph={activeEditorGlyph}>
              {canIsolate || canDuplicate || canTakeTouched ? (
                <>
                  {canIsolate ? (
                    <EditOnlyButton glyph={activeEditorGlyph} />
                  ) : null}
                  {canDuplicate ? (
                    <DuplicateButton glyph={activeEditorGlyph} />
                  ) : null}
                  {canTakeTouched ? <TakeTouchedButton /> : null}
                </>
              ) : null}
            </CanvasResizeOptions>
          ) : null}
        </CanvasTopBars>
      ) : null}

      <StrokeOptions
        glyph={activeEditorGlyph}
        canEdit={!isReadOnlyPreview}
        toolId={activeToolId}
        onSelectTool={handleToolSelect}
        onUndo={handleUndo}
        onRedo={handleRedo}
      />

      <CanvasWorkspaceOverlay
        activeToolId={activeToolId}
        brushSettings={brushSettings}
        canRedo={futureStatesLength > 0 && activeToolId !== 'tracing'}
        canUndo={pastStatesLength > 0 && activeToolId !== 'tracing'}
        hasNextGlyph={Boolean(adjacentOverviewGlyphs.next)}
        hasPreviousGlyph={Boolean(adjacentOverviewGlyphs.previous)}
        nextGlyphLabel={
          adjacentOverviewGlyphs.next
            ? getGlyphDisplayCharacter(adjacentOverviewGlyphs.next) ||
              adjacentOverviewGlyphs.next.id
            : null
        }
        onNextGlyph={selectNextGlyph}
        onPreviousGlyph={selectPreviousGlyph}
        onBrushSettingsChange={handleBrushSettingsChange}
        previousGlyphLabel={
          adjacentOverviewGlyphs.previous
            ? getGlyphDisplayCharacter(adjacentOverviewGlyphs.previous) ||
              adjacentOverviewGlyphs.previous.id
            : null
        }
        onRedo={handleRedo}
        onSelectTool={handleToolSelect}
        onUndo={handleUndo}
      />
      <ColumnStrip
        toolId={activeToolId}
        glyphId={activeEditorGlyphId}
        glyphIndex={editorActiveGlyphIndex}
        isInColumn={isInColumn}
        hasSelection={selectedNodeIds.length > 0}
      />
      <CompareBar editedGlyphId={activeEditorGlyphId} comparison={comparison} />
      <CanvasTracingImage glyphId={activeEditorGlyphId} />
      <CanvasOutlineMarks {...outlineMarks} />
      <CanvasComments {...comments} />
    </Box>
  )
}
