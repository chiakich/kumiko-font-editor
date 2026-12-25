import { toaster } from '@/components/ui/toaster'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { listGlyphLayers } from '@/domain/glyphLayerOps'
import {
  getEffectiveNodeType,
  getGlyphLayer,
  getLayerMetrics,
  isPathEndpointNode,
  type KumikoColor,
  type NodeType,
} from '@/domain'
import { deleteGlyphsWithUndo } from '@/features/common/glyphInspector/utils/deleteGlyphs'
import { useStableCallback } from '@/hooks/useStableCallback'
import { useStore } from '@/store'
import type { PathBooleanOperation } from '@/lib/pathBooleanOperations'
import { useFlushCurrentDraft } from '@/hooks/useFlushCurrentDraft'
import { isInterpolatedGlyphLocation } from '@/font/designspaceLocation'
import {
  interpolateGlyphLayer,
  type InterpolationModelError,
} from '@/font/glyphInterpolation'
import type { GlyphCompatibilityIssue } from '@/font/glyphCompatibility'
import { findSelectedLine } from '@/lib/curves/selectedLine'
import {
  parseNumberInput,
  parseSelectedNode,
} from '@/features/common/glyphInspector/utils/utils'

export interface InterpolationDiagnostics {
  issues: GlyphCompatibilityIssue[]
  modelErrors: InterpolationModelError[]
  canInterpolate: boolean
  isFallback: boolean
  baseLayerName: string | null
}

export function useRightPanelModel() {
  const selectedGlyphId = useStore((state) => state.selectedGlyphId)
  const workspaceView = useStore((state) => state.workspaceView)
  const selectedNodeIds = useStore((state) => state.selectedNodeIds)
  const selectedSegment = useStore((state) => state.selectedSegment)
  const fontData = useStore((state) => state.fontData)
  const editLocation = useStore((state) => state.editLocation)
  const isDesignspaceScrubbing = useStore(
    (state) => state.isDesignspaceScrubbing
  )
  const updateNodePosition = useStore((state) => state.updateNodePosition)
  const updateNodePositions = useStore((state) => state.updateNodePositions)
  const updateNodeType = useStore((state) => state.updateNodeType)
  const updateGlyphMetrics = useStore((state) => state.updateGlyphMetrics)
  const setGlyphColor = useStore((state) => state.setGlyphColor)
  const applyPathBooleanOperation = useStore(
    (state) => state.applyPathBooleanOperation
  )
  const applyOutlineOffset = useStore((state) => state.applyOutlineOffset)
  const convertLineSegmentToCurve = useStore(
    (state) => state.convertLineSegmentToCurve
  )
  const setSelectedLayerId = useStore((state) => state.setSelectedLayerId)
  const setActiveMasterId = useStore((state) => state.setActiveMasterId)
  const setWorkspaceView = useStore((state) => state.setWorkspaceView)
  const { t } = useTranslation()
  const flushCurrentDraft = useFlushCurrentDraft()
  const glyph =
    selectedGlyphId && fontData ? fontData.glyphs[selectedGlyphId] : null
  const isInterpolatedLocation = isInterpolatedGlyphLocation(
    fontData,
    glyph,
    editLocation
  )
  const isInterpolatedPreview = isDesignspaceScrubbing || isInterpolatedLocation
  const interpolationDiagnostics =
    useMemo<InterpolationDiagnostics | null>(() => {
      const axes = fontData?.axes
      const sources = fontData?.sources
      if (
        !glyph ||
        !axes?.axes.length ||
        Object.keys(sources ?? {}).length <= 1
      ) {
        return null
      }

      const result = interpolateGlyphLayer({
        glyph,
        axes,
        sources,
        location: editLocation,
      })
      const hasDiagnostics =
        result.issues.length > 0 ||
        result.modelErrors.length > 0 ||
        !result.layer

      if (!hasDiagnostics) {
        return null
      }

      return {
        issues: result.issues,
        modelErrors: result.modelErrors,
        canInterpolate: Boolean(result.layer),
        isFallback:
          isInterpolatedLocation && !result.layer && Boolean(result.baseLayer),
        baseLayerName: result.baseLayer?.name ?? result.baseLayer?.id ?? null,
      }
    }, [
      editLocation,
      fontData?.axes,
      fontData?.sources,
      glyph,
      isInterpolatedLocation,
    ])
  const activeLayer = getGlyphLayer(glyph ?? undefined, null)
  const activeLayerMetrics = useMemo(
    () => activeLayer && getLayerMetrics(activeLayer),
    [activeLayer]
  )
  const availableLayers = glyph ? listGlyphLayers(glyph) : []
  const nodeRef = parseSelectedNode(selectedNodeIds[0])
  const selectedPath =
    activeLayer && nodeRef
      ? activeLayer.paths.find((path) => path.id === nodeRef.pathId)
      : null
  const selectedNode =
    selectedPath && nodeRef
      ? selectedPath.nodes.find((node) => node.id === nodeRef.nodeId)
      : null
  const effectiveNodeType =
    selectedPath && selectedNode
      ? getEffectiveNodeType(selectedPath, selectedNode)
      : undefined
  const isOnCurveNode =
    effectiveNodeType === 'corner' || effectiveNodeType === 'smooth'
  const isEndpointNode =
    selectedPath && selectedNode
      ? isPathEndpointNode(selectedPath, selectedNode.id)
      : false

  const handleCoordinateChange = (axis: 'x' | 'y', value: string) => {
    if (isInterpolatedPreview || !glyph || !nodeRef || !selectedNode) {
      return
    }

    updateNodePosition(glyph.id, nodeRef.pathId, nodeRef.nodeId, {
      x: axis === 'x' ? parseNumberInput(value) : selectedNode.x,
      y: axis === 'y' ? parseNumberInput(value) : selectedNode.y,
    })
  }

  const handleNodeTypeChange = (type: NodeType) => {
    if (isInterpolatedPreview || !glyph || !nodeRef) {
      return
    }

    updateNodeType(glyph.id, nodeRef.pathId, nodeRef.nodeId, type)
  }

  const handleMetricsChange = (
    field: 'lsb' | 'rsb' | 'width',
    value: string
  ) => {
    if (isInterpolatedPreview || !glyph || value.trim() === '') {
      return
    }

    updateGlyphMetrics(glyph.id, {
      [field]: parseNumberInput(value),
    })
  }

  const handleGlyphColorChange = useStableCallback(
    (color: KumikoColor | null) => {
      if (!glyph) {
        return
      }

      setGlyphColor(glyph.id, color)
    }
  )

  const shownSegment =
    selectedSegment ??
    findSelectedLine(activeLayer?.paths ?? [], selectedNodeIds)
  const handleConvertSelectedSegment = () => {
    if (
      isInterpolatedPreview ||
      !glyph ||
      !shownSegment ||
      shownSegment.type !== 'line'
    ) {
      return
    }

    convertLineSegmentToCurve(
      glyph.id,
      shownSegment.pathId,
      shownSegment.startNodeId,
      shownSegment.endNodeId
    )
  }

  const handleMoveSelection = (
    updates: Array<{
      pathId: string
      nodeId: string
      newPos: { x: number; y: number }
    }>
  ) => {
    if (isInterpolatedPreview || !glyph || updates.length === 0) {
      return
    }

    updateNodePositions(glyph.id, updates)
  }

  const handlePathOperation = (
    operation: PathBooleanOperation,
    pathIds: string[]
  ) => {
    if (isInterpolatedPreview || !glyph || pathIds.length < 2) {
      return
    }

    if (applyPathBooleanOperation(glyph.id, pathIds, operation).length === 0) {
      toaster.create({
        title: t('editor.pathOpsUnchanged'),
        type: 'info',
        duration: 2200,
        closable: true,
      })
    }
  }

  const handleOutlineOffset = (
    distance: number,
    cleanup: boolean,
    pathIds: string[] | null
  ) => {
    if (isInterpolatedPreview || !glyph || distance === 0) {
      return
    }

    applyOutlineOffset(glyph.id, distance, { cleanup, pathIds })
  }

  const handleDeleteGlyph = async () => {
    if (!glyph) {
      return
    }

    const glyphId = glyph.id
    try {
      await deleteGlyphsWithUndo([glyphId])
      await flushCurrentDraft()
      toaster.create({
        title: '已刪除字符',
        description: `${glyphId} 已從目前專案移除。`,
        type: 'success',
        duration: 2200,
        closable: true,
      })
    } catch (error) {
      toaster.create({
        title: t('editor.unusedGlyphDeleteSaveFailed'),
        description: t('editor.unusedGlyphDeleteSaveFailedDescription'),
        type: 'error',
        duration: 3600,
        closable: true,
      })
      console.warn('Flush after glyph deletion failed.', error)
    }
  }

  // Layer panel rows: a font source switches the active master (font-wide),
  // anything else (backups) is a per-glyph layer selection.
  const selectLayer = (layerId: string) => {
    if (useStore.getState().fontData?.sources?.[layerId]) {
      setActiveMasterId(layerId)
    } else {
      setSelectedLayerId(layerId)
    }
  }

  return {
    activeLayer,
    availableLayers,
    selectLayer,
    activeLayerMetrics,
    effectiveNodeType,
    glyph,
    interpolationDiagnostics,
    isInterpolatedPreview,
    isEndpointNode,
    isOnCurveNode,
    nodeRef,
    selectedNodeIds,
    selectedNode,
    selectedSegment,
    shownSegment,
    workspaceView,
    fontData,
    handleConvertSelectedSegment,
    handleCoordinateChange,
    handleDeleteGlyph,
    handleGlyphColorChange,
    handleMetricsChange,
    handleMoveSelection,
    handleNodeTypeChange,
    handleOutlineOffset,
    handlePathOperation,
    setWorkspaceView,
  }
}
