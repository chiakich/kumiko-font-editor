import { packPaths } from '@/font/packPaths'
import { useEffect, useMemo, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { getUnitsPerEm } from '@/features/editor/vertical/cell'
import { getColumnCursorY } from '@/features/editor/vertical/column'
import type { CanvasController, PositionedGlyph } from '@/sceneView'
import { SceneController } from '@/features/editor/tools'
import { useGlyphInsight } from '@/features/editor/insight/glyphInsight'
import { buildStructureGuideModel } from '@/features/editor/insight/structureGuideModel'
import { isDrawingTool } from '@/features/editor/tools/penInput'
import type { PartReplacementPreview } from '@/store/types'
import type { ToolId } from '@/features/editor/canvas/workspace/types'
import { getGlyphUnicodeChar } from '@/lib/glyph/glyphUnicode'
import { buildReferenceCharPath } from '@/lib/referenceFont/referenceFontStore'
import { parsePointSelection } from '@/lib/glyph/glyphSelection'
import { buildSelectionBox } from '@/features/editor/strokes/selectionBox'
import { getGlyphLayer, type FontData, type PathData } from '@/domain'

const hexColorToRgba = (hexColor: string, opacity: number) => {
  const match = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hexColor)
  if (!match) {
    return `rgba(31, 111, 235, ${Math.min(1, Math.max(0, opacity))})`
  }
  const red = Number.parseInt(match[1], 16)
  const green = Number.parseInt(match[2], 16)
  const blue = Number.parseInt(match[3], 16)
  const alpha = Math.min(1, Math.max(0, opacity))
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`
}

const buildPath2DFromPaths = (paths: PathData[]) =>
  new Path2D(packPaths(paths).toSVGPath())

// Whoever draws the next part by hand needs no other drawing of it below.
export const getShownPartPreview = (
  preview: PartReplacementPreview | null,
  toolId: ToolId
) => (preview?.isSuggested && isDrawingTool(toolId) ? null : preview)

interface CanvasSceneModelSyncOptions {
  activeEditorGlyphId: string | null
  activeToolId: ToolId
  canvasControllerRef: RefObject<CanvasController | null>
  canEdit: boolean
  componentGhostPaths: PathData[] | null
  partReplacementPreview: PartReplacementPreview | null
  componentTargetRect: {
    xMin: number
    yMin: number
    xMax: number
    yMax: number
  } | null
  editorTextCursorIndex: number
  fontData: FontData | null
  getCursorX: (cursorIndex: number) => number
  hideActiveLayer: boolean
  positionedGlyph: PositionedGlyph | undefined
  positionedGlyphs: PositionedGlyph[]
  referenceFontChar: string | null
  referenceFontColor: string
  referenceFontName: string | null
  referenceFontOpacity: number
  referenceFontVisible: boolean
  sceneControllerRef: RefObject<SceneController | null>
  selectedNodeIds: string[]
  visibleBackdropLayerIds: string[]
}

export function useCanvasSceneModelSync({
  activeEditorGlyphId,
  activeToolId,
  canvasControllerRef,
  canEdit,
  componentGhostPaths,
  partReplacementPreview,
  componentTargetRect,
  editorTextCursorIndex,
  fontData,
  getCursorX,
  hideActiveLayer,
  positionedGlyph,
  positionedGlyphs,
  referenceFontChar,
  referenceFontColor,
  referenceFontName,
  referenceFontOpacity,
  referenceFontVisible,
  sceneControllerRef,
  selectedNodeIds,
  visibleBackdropLayerIds,
}: CanvasSceneModelSyncOptions) {
  const partPreview = getShownPartPreview(partReplacementPreview, activeToolId)
  useEffect(() => {
    const sceneController = sceneControllerRef.current
    const controller = canvasControllerRef.current
    if (!sceneController || !controller) {
      return
    }

    const ghostPaths = componentGhostPaths ?? partPreview?.added
    const removedPaths = componentGhostPaths ? null : partPreview?.removed
    sceneController.sceneModel.componentGhostPath = ghostPaths?.length
      ? buildPath2DFromPaths(ghostPaths)
      : undefined
    sceneController.sceneModel.componentRemovalPath = removedPaths?.length
      ? buildPath2DFromPaths(removedPaths)
      : undefined
    sceneController.sceneModel.componentTargetBox =
      componentTargetRect ?? undefined
    controller.requestUpdate()
  }, [
    canvasControllerRef,
    componentGhostPaths,
    componentTargetRect,
    partPreview,
    sceneControllerRef,
  ])

  const { t } = useTranslation()
  const cellLabels = useMemo(
    () => ({ top: t('editor.cellTop'), bottom: t('editor.cellBottom') }),
    [t]
  )
  const insight = useGlyphInsight()
  const structureGuide = useMemo(
    () =>
      insight.showBands &&
      insight.sample &&
      insight.baseline &&
      insight.sample.glyphId === activeEditorGlyphId
        ? buildStructureGuideModel(insight.sample, insight.baseline)
        : undefined,
    [activeEditorGlyphId, insight.baseline, insight.sample, insight.showBands]
  )

  useEffect(() => {
    const sceneController = sceneControllerRef.current
    const controller = canvasControllerRef.current
    if (!sceneController || !controller) {
      return
    }
    sceneController.sceneModel.structureGuide = structureGuide
    controller.requestUpdate()
  }, [canvasControllerRef, sceneControllerRef, structureGuide])

  useEffect(() => {
    const sceneController = sceneControllerRef.current
    const controller = canvasControllerRef.current
    if (!sceneController || !controller) {
      return
    }

    const glyph = activeEditorGlyphId
      ? fontData?.glyphs[activeEditorGlyphId]
      : null
    const fallbackChar = getGlyphUnicodeChar(glyph ?? undefined)
    const char = referenceFontChar || fallbackChar
    const unitsPerEm = fontData?.unitsPerEm ?? 1000
    const advanceWidth =
      getGlyphLayer(glyph ?? undefined, null)?.metrics.width ?? unitsPerEm

    sceneController.sceneModel.referencePath =
      referenceFontVisible && referenceFontName && char
        ? (buildReferenceCharPath(char, unitsPerEm, advanceWidth) ?? undefined)
        : undefined
    sceneController.sceneModel.referenceFillColor = hexColorToRgba(
      referenceFontColor,
      referenceFontOpacity
    )
    controller.requestUpdate()
  }, [
    activeEditorGlyphId,
    canvasControllerRef,
    fontData,
    referenceFontChar,
    referenceFontColor,
    referenceFontName,
    referenceFontOpacity,
    referenceFontVisible,
    sceneControllerRef,
  ])

  useEffect(() => {
    const sceneController = sceneControllerRef.current
    const controller = canvasControllerRef.current
    if (!sceneController || !controller) {
      return
    }

    const glyph = activeEditorGlyphId
      ? fontData?.glyphs[activeEditorGlyphId]
      : null
    const activeLayerId = glyph ? (glyph.activeLayerId ?? null) : null
    const paths: Path2D[] = []
    if (glyph) {
      for (const layerId of visibleBackdropLayerIds) {
        if (layerId === activeLayerId) {
          continue
        }
        const layer = getGlyphLayer(glyph, layerId)
        if (layer?.paths?.length) {
          paths.push(buildPath2DFromPaths(layer.paths))
        }
      }
    }
    sceneController.sceneModel.backdropPaths = paths.length ? paths : undefined
    sceneController.sceneModel.hideActiveLayer = hideActiveLayer
    controller.requestUpdate()
  }, [
    activeEditorGlyphId,
    canvasControllerRef,
    fontData,
    hideActiveLayer,
    sceneControllerRef,
    visibleBackdropLayerIds,
  ])

  useEffect(() => {
    const sceneController = sceneControllerRef.current
    const controller = canvasControllerRef.current
    if (!sceneController || !controller) {
      return
    }

    sceneController.sceneModel.glyph = positionedGlyph
    sceneController.sceneModel.glyphs = positionedGlyphs
    if (activeToolId === 'text') {
      const metrics = fontData?.lineMetricsHorizontalLayout
      const yMin = metrics?.descender?.value ?? -220
      const yMax = metrics?.ascender?.value ?? 900
      const columnY = positionedGlyphs[0]?.vertical
        ? getColumnCursorY(positionedGlyphs, editorTextCursorIndex)
        : null
      sceneController.sceneModel.textCursor =
        columnY === null
          ? { x: getCursorX(editorTextCursorIndex), yMin, yMax }
          : undefined
      sceneController.sceneModel.columnCursor =
        columnY === null
          ? undefined
          : { y: columnY, xMin: 0, xMax: getUnitsPerEm(fontData) }
    } else {
      sceneController.sceneModel.textCursor = undefined
      sceneController.sceneModel.columnCursor = undefined
    }
    sceneController.sceneModel.cellLabels = cellLabels
    sceneController.sceneModel.unitsPerEm = fontData?.unitsPerEm
    sceneController.sceneModel.lineMetricsHorizontalLayout =
      fontData?.lineMetricsHorizontalLayout
    const pointIndexByNodeId = new Map<string, number>()
    positionedGlyph?.pointRefs?.forEach(({ pathId, nodeId }, index) => {
      const key = `${pathId}:${nodeId}`
      if (!pointIndexByNodeId.has(key)) {
        pointIndexByNodeId.set(key, index)
      }
    })
    const selectionPointIds = new Set(
      canEdit
        ? selectedNodeIds.flatMap((selectedNodeId) => {
            const pointIndex = pointIndexByNodeId.get(selectedNodeId)
            return pointIndex === undefined ? [] : [`point/${pointIndex}`]
          })
        : []
    )
    sceneController.sceneModel.selection = selectionPointIds
    sceneController.selection = selectionPointIds
    sceneController.sceneModel.canEdit = canEdit
    sceneController.sceneModel.selectionTransformBounds =
      activeToolId === 'pointer' &&
      !sceneController.selectedPathHit &&
      positionedGlyph?.glyph.path?.getPoint
        ? buildSelectionBox(
            sceneController.sceneModel,
            parsePointSelection(selectionPointIds)
          )
        : undefined

    controller.requestUpdate()
  }, [
    activeToolId,
    canEdit,
    canvasControllerRef,
    cellLabels,
    editorTextCursorIndex,
    fontData,
    getCursorX,
    positionedGlyph,
    positionedGlyphs,
    sceneControllerRef,
    selectedNodeIds,
  ])
}
