// 指標工具 - 節點、線段與框選互動

import { isSameGuideline } from '@/domain'
import {
  BaseTool,
  type EventStream,
  type ToolEvent,
} from '@/features/editor/tools/BaseTool'
import type { PathHitInfo, Point, PositionedGlyph } from '@/sceneView/SceneView'
import {
  getIndexedPointSelectionInRect,
  pointSelectionKey,
} from '@/lib/glyph/glyphSelection'
import { distance } from '@/lib/curves/bezier'
import type { HitTestResult } from '@/features/editor/tools/hitTestResult'
import { useStore } from '@/store'
import {
  applyPointerSelectionMode,
  buildPointSelectionFromSelection,
  getContourSelection,
  getPointByIndex,
  getPointerSelectionMode,
  getSegmentEndpointSelection,
  isOpenContourEndpoint,
  isSameSegment,
  type PointerSelectionMode,
} from '@/features/editor/tools/PointerTool/selection'
import {
  hasSamePoints,
  capturePointSnapshot,
  createInitialPointerDragState,
  type DragMode,
  type PointerDragState,
} from '@/features/editor/tools/PointerTool/state'
import {
  constrainDelta,
  constrainHandleDelta,
  getMetricSnapTargets,
  getSnappedDelta,
} from '@/features/editor/tools/PointerTool/snap'
import {
  getTransformCursor,
  getTransformHandleAtPoint,
  getTransformScaleUpdate,
} from '@/features/editor/tools/PointerTool/transform'
import { asyncEventIterator } from '@/features/editor/tools/PointerTool/events'
import {
  findHandleNodeIndices,
  getLinkedHandleDrag,
  getLinkedSmoothHandlePosition,
} from '@/features/editor/tools/PointerTool/handles'
import {
  deformDraggedSegment,
  expandPointIndicesForMove,
  getPreviewGlyphMetrics,
  invalidateGlyphPathCache,
  toggleSmoothFlag,
  updatePointPosition,
} from '@/features/editor/tools/PointerTool/pathEditing'
import {
  dragGuide,
  findGuideAtPoint,
  getGuideCursor,
} from '@/features/editor/tools/PointerTool/guideDrag'
import { commitMovedPoints } from '@/features/editor/tools/PointerTool/commit'
import { dragCell } from '@/features/editor/vertical/cellDrag'
import { getShownBearings } from '@/sceneView/cellBearings'
import { findCellGrip } from '@/sceneView/cellGrips'
import { StrokeEditing } from '@/features/editor/strokes/StrokeEditing'
import { buildSelectionBox } from '@/features/editor/strokes/selectionBox'
import {
  findStrokeOfPoint,
  getEditableStrokes,
  selectWholeStrokes,
} from '@/lib/strokes/shownStrokes'
import { startGapFinder } from '@/features/editor/tools/PointerTool/gapDrag'
import type { GapFinder } from '@/lib/spacing/gapSnap'
import { startDragShaping } from '@/features/editor/tools/PointerTool/dragShaping'
import type { ShapeKeeping } from '@/features/editor/shapeKeeping/shapeKeeping'
import { StrokeKeepingDrag } from '@/features/editor/tools/PointerTool/strokeKeepingDrag'
import {
  clearMarqueeOffer,
  offerTouched,
  selectTouched,
} from '@/features/editor/wholeShapes/touchedMarquee'
import { dragTurn } from '@/features/editor/wholeShapes/turning'
import { isOnTurnKnob } from '@/sceneView/turnKnob'
import { DragCopy } from '@/features/editor/wholeShapes/dragCopy'
import {
  isGrabbingInside,
  readWholeSelection,
  withWholeShapes,
  type WholeSelection,
} from '@/features/editor/wholeShapes/wholeSelection'

const INSIDE_DRAG_PIXELS = 4

export class PointerTool extends BaseTool {
  identifier = 'pointer-tool'

  private dragState: PointerDragState = createInitialPointerDragState()
  private strokeKeeping: StrokeKeepingDrag | null = null
  // Set while a drag moves nothing but whole contours.
  private draggedShapes: WholeSelection | null = null
  private dragCopy: DragCopy | null = null
  private gapFinder: GapFinder | undefined
  private shapeKeeping: ShapeKeeping | null = null
  private readonly strokeEditing = new StrokeEditing(
    this.sceneModel,
    this.sceneController,
    this.canvasController,
    (event) => this.localPoint(event)
  )
  private pointerType: string | undefined
  private draggedGlyph: PositionedGlyph | undefined
  private pointsAtStart = new Map<number, Point>()
  private doubleClickSelectionBase:
    | {
        selection: Set<string>
        selectedPathHit?: PathHitInfo
      }
    | undefined

  handleHover(event: ToolEvent): void {
    this.sceneModel.hoveredGuideline = null
    if (!this.sceneModel.canEdit) {
      this.sceneController.setHoverSelection(new Set())
      this.sceneController.setHoverPathHit(undefined)
      this.setCursor()
      this.canvasController.requestUpdate()
      return
    }

    const isOnKnob = this.isOnTurnKnob(event)
    const grip = isOnKnob ? null : this.findGrip(event)
    this.sceneModel.activeCellSide = grip?.side ?? null
    if (grip) {
      this.sceneController.setHoverSelection(new Set())
      this.sceneController.setHoverPathHit(undefined)
      this.setCursor('ns-resize')
      this.canvasController.requestUpdate()
      return
    }

    this.updateSelectionTransformBounds()
    if (isOnKnob) {
      this.sceneController.setHoverSelection(new Set())
      this.sceneController.setHoverPathHit(undefined)
      this.setCursor('grab')
      this.canvasController.requestUpdate()
      return
    }
    const strokeCursor = this.strokeEditing.getCursor(this.localPoint(event))
    if (strokeCursor) {
      this.sceneController.setHoverSelection(new Set())
      this.sceneController.setHoverPathHit(undefined)
      this.setCursor(strokeCursor)
      this.canvasController.requestUpdate()
      return
    }

    const transformHandle = getTransformHandleAtPoint(
      this.localPoint(event),
      this.sceneModel.selectionTransformBounds,
      this.canvasController.magnification
    )
    if (transformHandle) {
      this.sceneController.setHoverSelection(new Set())
      this.sceneController.setHoverPathHit(undefined)
      this.setCursor(getTransformCursor(transformHandle))
      this.canvasController.requestUpdate()
      return
    }

    const hit = this.sceneController.hitTestAtPoint(
      this.localPoint(event),
      this.sceneController.mouseClickMargin,
      this.sceneController.selection
    )
    const guide = this.findMovableGuide(this.localPoint(event), hit)
    this.sceneModel.hoveredGuideline = guide

    if (hit.type === 'point' || hit.type === 'handle') {
      this.sceneController.setHoverSelection(hit.selection)
      this.sceneController.setHoverPathHit(undefined)
      this.setCursor('pointer')
    } else if (hit.type === 'line-segment' || hit.type === 'curve-segment') {
      this.sceneController.setHoverSelection(new Set())
      this.sceneController.setHoverPathHit(hit.pathHit)
      this.setCursor('pointer')
    } else {
      this.sceneController.setHoverSelection(new Set())
      this.sceneController.setHoverPathHit(undefined)
      this.setCursor(guide ? getGuideCursor(guide) : undefined)
    }
    if (!guide && this.isInsideSelection(this.localPoint(event), hit)) {
      this.setCursor(
        event.altKey &&
          readWholeSelection(this.sceneModel, this.sceneController.selection)
            .isOnlyWhole
          ? 'copy'
          : 'move'
      )
    }

    this.canvasController.requestUpdate()
  }

  private isInsideSelection(point: Point, hit: HitTestResult) {
    return isGrabbingInside(
      this.sceneModel,
      this.sceneController.selection,
      this.canvasController,
      point,
      hit,
      this.sceneController.mouseClickMargin
    )
  }

  // Null outside of a column.
  private findGrip(event: ToolEvent) {
    return findCellGrip(
      this.sceneModel.glyph,
      this.canvasController,
      this.localPoint(event),
      event.pointerType === 'touch' ? 8 : 0
    )
  }

  private findGuide(point: Point, hit: HitTestResult) {
    return findGuideAtPoint(
      this.sceneModel.glyph?.glyph.guidelines,
      point,
      this.sceneController.mouseClickMargin /
        2 /
        this.canvasController.magnification,
      hit
    )
  }

  // Null when there is none, or when it is locked.
  private findMovableGuide(point: Point, hit: HitTestResult) {
    const guide = this.findGuide(point, hit)
    // A marquee can start inside a contour.
    const isInTheWay =
      hit.type === 'contour-interior' &&
      !isSameGuideline(this.sceneModel.selectedGuideline, guide)
    return guide?.locked || isInTheWay ? null : guide
  }

  async handleDrag(
    eventStream: EventStream,
    initialEvent: ToolEvent
  ): Promise<void> {
    initialEvent.preventDefault()
    this.pointerType = initialEvent.pointerType
    clearMarqueeOffer()
    if (!this.sceneModel.canEdit) {
      eventStream.done()
      this.sceneController.setSelection(new Set())
      this.sceneController.setSelectedPathHit(undefined)
      this.canvasController.requestUpdate()
      return
    }

    const point = this.localPoint(initialEvent)
    if (this.isOnTurnKnob(initialEvent)) {
      this.setCursor('grabbing')
      await dragTurn({
        eventStream,
        start: point,
        localPoint: (event) => this.localPoint(event),
        model: this.sceneModel,
        controller: this.sceneController,
        canvas: this.canvasController,
      })
      this.setCursor()
      this.updateSelectionTransformBounds()
      return
    }
    const grip = this.findGrip(initialEvent)
    if (grip) {
      await dragCell({
        side: grip.side,
        start: point,
        eventStream,
        localPoint: (event) => this.localPoint(event),
        model: this.sceneModel,
        canvas: this.canvasController,
      })
      return
    }
    const transformHandle = this.findTransformHandle(
      point,
      initialEvent.pointerType === 'touch'
    )
    const hit = this.sceneController.hitTestAtPoint(
      point,
      this.sceneController.mouseClickMargin,
      this.sceneController.selection
    )

    const selectionMode = getPointerSelectionMode(initialEvent)

    if (initialEvent.detail === 2 || initialEvent.myTapCount === 2) {
      initialEvent.preventDefault()
      eventStream.done()
      const selectionBase = this.doubleClickSelectionBase
      if (
        this.strokeEditing.handleDoublePress(
          point,
          selectionBase?.selection,
          this.pointerType === 'touch'
        )
      ) {
        return
      }
      this.dragState = {
        ...createInitialPointerDragState(),
        anchorPoint: point,
        currentPoint: point,
        pendingHit: hit,
        selectionMode,
        initialSelection: new Set(
          selectionBase?.selection ?? this.sceneController.selection
        ),
        initialSelectedPathHit:
          selectionBase?.selectedPathHit ??
          this.sceneController.selectedPathHit,
        altKey: initialEvent.altKey,
        transformHandle,
      }
      this.handleDoubleClick(this.preferContour(point, hit))
      this.dragState = createInitialPointerDragState()
      this.doubleClickSelectionBase = undefined
      return
    }

    if ((initialEvent.detail ?? 1) <= 1) {
      this.doubleClickSelectionBase = {
        selection: new Set(this.sceneController.selection),
        selectedPathHit: this.sceneController.selectedPathHit,
      }
    }

    const isForStroke = await this.strokeEditing.handlePress({
      eventStream,
      point,
      transformHandle,
      isToggling: selectionMode === 'toggle',
    })
    if (isForStroke) {
      this.updateSelectionTransformBounds()
      return
    }

    const guide =
      transformHandle || selectionMode !== 'replace'
        ? null
        : this.findMovableGuide(point, hit)
    if (this.sceneModel.selectedGuideline && !guide) {
      this.sceneController.onSelectGuideline?.(null)
    }
    if (guide) {
      this.sceneController.setSelection(new Set())
      this.sceneController.setSelectedPathHit(undefined)
      this.updateSelectionTransformBounds()
      this.sceneController.onSelectGuideline?.({
        scope: guide.scope,
        id: guide.id,
        ownerId: guide.ownerId,
      })
      await dragGuide({
        guide,
        start: point,
        eventStream,
        localPoint: (event) => this.localPoint(event),
        model: this.sceneModel,
        controller: this.sceneController,
        canvas: this.canvasController,
      })
      return
    }

    this.dragState = {
      mode: 'pending',
      anchorPoint: point,
      currentPoint: point,
      pendingHit: hit,
      selectionMode,
      initialSelection: new Set(this.sceneController.selection),
      initialSelectedPathHit: this.sceneController.selectedPathHit,
      selectionToRestore: new Set(),
      activePointIndices: [],
      pathSnapshot: new Map(),
      snappedDelta: { x: 0, y: 0, guides: [] },
      isInside:
        !transformHandle &&
        selectionMode !== 'toggle' &&
        this.isInsideSelection(point, hit),
      didMove: false,
      altKey: initialEvent.altKey,
      transformHandle,
      transformBounds: this.sceneModel.selectionTransformBounds
        ? {
            xMin: this.sceneModel.selectionTransformBounds.xMin,
            yMin: this.sceneModel.selectionTransformBounds.yMin,
            xMax: this.sceneModel.selectionTransformBounds.xMax,
            yMax: this.sceneModel.selectionTransformBounds.yMax,
          }
        : undefined,
      pointToggleOnClick: undefined,
    }

    if (
      !transformHandle &&
      !this.dragState.isInside &&
      (hit.type === 'point' || hit.type === 'handle') &&
      (!initialEvent.altKey || this.isOfSelection(hit))
    ) {
      this.preparePointInteraction(hit)
    }

    this.draggedShapes = null
    this.rememberPoints()
    let lastEvent: ToolEvent | undefined
    const applyModifiers = (keyEvent: KeyboardEvent) => {
      const { altKey, ctrlKey, shiftKey } = keyEvent
      if (keyEvent.type === 'keydown' && keyEvent.key === 'Escape') {
        this.cancelDrag()
        return
      }
      // A held key repeats, which is no movement.
      const hasChanged =
        altKey !== lastEvent?.altKey ||
        ctrlKey !== lastEvent.ctrlKey ||
        shiftKey !== lastEvent.shiftKey
      if (lastEvent && hasChanged) {
        lastEvent = { ...lastEvent, altKey, ctrlKey, shiftKey }
        this.handleDragMove(lastEvent)
      }
    }
    window.addEventListener('keydown', applyModifiers)
    window.addEventListener('keyup', applyModifiers)
    try {
      for await (const event of asyncEventIterator(eventStream)) {
        lastEvent = event
        this.handleDragMove(event)
      }
    } finally {
      window.removeEventListener('keydown', applyModifiers)
      window.removeEventListener('keyup', applyModifiers)
    }

    this.handleDragEnd(lastEvent, eventStream.isForMenu)
    this.dragState = createInitialPointerDragState()
  }

  // Nothing moves any more until the button is released.
  private cancelDrag() {
    const { mode } = this.dragState
    if (mode === 'pending' || mode === 'rect-select') return
    this.dragState.isCancelled = true
    this.strokeKeeping?.stop()
    this.strokeKeeping = null
    if (this.getDraggedPath()) this.draggedGlyph = this.sceneModel.glyph
    this.takeBackDrag()
    this.dragCopy?.cancel()
    this.dragCopy = null
    this.sceneModel.alignmentGuides = []
    this.sceneModel.gapMarks = []
    this.updateSelectionTransformBounds()
    this.sceneController.onClearPreviewGlyphMetrics?.(
      this.sceneModel.glyph?.glyphId
    )
    this.canvasController.requestUpdate()
  }

  private handleDragMove(event: ToolEvent) {
    if (this.dragState.isCancelled) return
    const currentPoint = this.localPoint(event)
    this.dragState.currentPoint = currentPoint
    this.dragState.takesWhole = event.altKey

    if (
      this.dragState.mode === 'pending' &&
      BaseTool.shouldInitiateDrag(
        this.dragState.anchorPoint,
        currentPoint,
        this.dragState.isInside
          ? Math.max(
              3,
              INSIDE_DRAG_PIXELS / this.canvasController.magnification
            )
          : undefined
      )
    ) {
      this.dragState.mode = this.resolveDragMode(this.dragState.pendingHit)
      this.dragState.didMove = true
      this.beginResolvedMode(event)
    }

    if (this.dragState.mode === 'pending') {
      return
    }

    this.dragState.didMove = true

    if (this.dragState.mode === 'rect-select') {
      this.updateRectSelection()
      this.canvasController.requestUpdate()
      return
    }

    this.switchCopying(event.altKey)
    const path = this.getDraggedPath()
    if (!path) {
      this.sceneModel.alignmentGuides = []
      this.sceneModel.gapMarks = []
      this.canvasController.requestUpdate()
      return
    }

    const movement = this.getMovement(currentPoint, event.shiftKey)
    const snappedDelta = getSnappedDelta(path, {
      activePointIndices: this.dragState.activePointIndices,
      mode: this.dragState.mode,
      pathSnapshot: this.dragState.pathSnapshot,
      magnification: this.canvasController.magnification,
      ...movement,
      handleNodeIndices: this.dragState.handleNodeIndices,
      isSnappingPaused: event.ctrlKey,
      targets: getMetricSnapTargets(this.sceneModel),
      guidelines: this.sceneModel.glyph?.glyph.guidelines,
      gaps: this.gapFinder,
    })
    this.dragState.snappedDelta = snappedDelta
    this.sceneModel.alignmentGuides = snappedDelta.guides
    this.sceneModel.gapMarks = event.ctrlKey
      ? []
      : (['x', 'y'] as const).flatMap((axis) =>
          movement.lockedAxis === axis || snappedDelta[axis] === 0
            ? []
            : (this.gapFinder?.listMarks(axis, snappedDelta, currentPoint) ??
              [])
        )

    if (
      this.dragState.mode === 'point-drag' ||
      this.dragState.mode === 'line-segment-drag' ||
      this.dragState.mode === 'curve-segment-drag'
    ) {
      for (const index of this.dragState.activePointIndices) {
        const snapshotPoint = this.dragState.pathSnapshot.get(index)
        if (!snapshotPoint) continue
        updatePointPosition(path, {
          index,
          x: snapshotPoint.x + snappedDelta.x,
          y: snapshotPoint.y + snappedDelta.y,
        })
      }

      if (this.dragState.mode === 'point-drag' && this.dragState.linkedHandle) {
        this.updateLinkedSmoothHandle(path, snappedDelta.x, snappedDelta.y)
      }
      this.dragState.shapedHandles = this.shapeKeeping?.place(
        snappedDelta,
        event.altKey
      )
      this.dragState.shapedHandles?.forEach(({ x, y }, index) =>
        updatePointPosition(path, { index, x, y })
      )
    } else if (this.dragState.mode === 'curve-segment-deform') {
      deformDraggedSegment(path, {
        pointIndices: this.dragState.activePointIndices,
        pathSnapshot: this.dragState.pathSnapshot,
        dx: snappedDelta.x,
        dy: snappedDelta.y,
      })
      this.sceneModel.alignmentGuides = []
    } else if (this.dragState.mode === 'transform-scale') {
      this.updateTransformScale(path, currentPoint, event)
      this.sceneModel.alignmentGuides = []
    }

    this.showMovedPoints(path)
  }

  // A drag knows its points by number, so it ends when these change.
  private getDraggedPath() {
    const { glyph } = this.sceneModel
    return glyph && hasSamePoints(glyph, this.draggedGlyph)
      ? glyph.glyph.path
      : undefined
  }

  // Alt can be pressed and released on the way.
  private switchCopying(isCopying: boolean) {
    const shapes = this.draggedShapes
    if (
      !shapes ||
      isCopying === Boolean(this.dragCopy) ||
      !this.getDraggedPath()
    ) {
      return
    }
    this.draggedGlyph = this.sceneModel.glyph
    this.takeBackDrag()
    this.dragCopy?.cancel()
    this.dragCopy = isCopying
      ? DragCopy.start(
          this.sceneModel,
          this.sceneController,
          this.canvasController,
          shapes
        )
      : null
    this.rememberPoints()
    this.dragState.activePointIndices =
      this.dragCopy?.pointIndices ?? shapes.pointIndices
    this.gapFinder = startGapFinder(
      this.sceneModel.glyph,
      shapes.pointIndices,
      Boolean(this.dragCopy)
    )
    this.dragState.pathSnapshot = capturePointSnapshot(
      this.draggedGlyph?.glyph.path,
      this.dragState.activePointIndices
    )
    this.setCursor(this.dragCopy ? 'copy' : 'move')
  }

  private rememberPoints() {
    this.draggedGlyph = this.sceneModel.glyph
    this.pointsAtStart = capturePointSnapshot(this.draggedGlyph?.glyph.path, [
      ...(this.draggedGlyph?.pointRefs ?? []).keys(),
    ])
  }

  // The outline is kept to be shown again when the user comes back to it.
  private takeBackDrag() {
    const glyph = this.draggedGlyph?.glyph
    if (!glyph) {
      return
    }
    this.pointsAtStart.forEach(({ x, y }, index) =>
      updatePointPosition(glyph.path, { index, x, y })
    )
    invalidateGlyphPathCache(glyph)
  }

  private showMovedPoints(path: PositionedGlyph['glyph']['path']) {
    // The end of a stroke has no box, whatever it looks like on the way.
    if (!this.shapeKeeping?.isOnlyEnds) this.updateSelectionTransformBounds()
    this.updatePreviewGlyphMetrics(path)
    invalidateGlyphPathCache(this.sceneModel.glyph?.glyph)
    this.canvasController.requestUpdate()
  }

  private getMovement(currentPoint: Point, isConstrained: boolean) {
    const { anchorPoint, handleNodeIndices, pathSnapshot, pendingHit } =
      this.dragState
    const dx = currentPoint.x - anchorPoint.x
    const dy = currentPoint.y - anchorPoint.y
    if (!isConstrained) {
      return { dx, dy, lockedAxis: undefined }
    }
    const node = pathSnapshot.get(handleNodeIndices?.[0] ?? -1)
    const handle =
      pendingHit.type === 'handle'
        ? pathSnapshot.get(pendingHit.pointIndex)
        : undefined
    return node && handle
      ? constrainHandleDelta(handle, node, dx, dy)
      : constrainDelta(dx, dy)
  }

  private handleDragEnd(event?: ToolEvent, isForMenu = false) {
    this.strokeKeeping?.finish()
    this.strokeKeeping = null
    this.gapFinder = undefined
    const { shapeKeeping } = this
    this.shapeKeeping = null
    if (this.dragState.isCancelled) return
    this.sceneModel.gapMarks = []
    let finalRectSelection: Set<string> | undefined
    if (this.dragState.mode === 'rect-select') {
      finalRectSelection = this.getMarqueeSelection()
      this.sceneModel.selectionRect = undefined
    }

    if (!this.dragState.didMove) {
      this.sceneController.onClearPreviewGlyphMetrics?.(
        this.sceneModel.glyph?.glyphId
      )
      if (!isForMenu || !this.isPressOnSelection()) {
        this.handleClick(this.dragState.pendingHit)
      }
      this.canvasController.requestUpdate()
      return
    }

    if (!this.getDraggedPath()) {
      this.takeBackDrag()
    }
    if (!this.sceneModel.glyph?.glyph.path) {
      return
    }

    if (this.dragCopy) {
      this.dragCopy.finish(this.dragState.snappedDelta)
    } else if (finalRectSelection || this.getDraggedPath()) {
      // The box is made anew as soon as the points are saved.
      shapeKeeping?.remember(
        this.dragState.snappedDelta,
        event?.altKey ?? false
      )
      commitMovedPoints(
        this.sceneModel.glyph,
        this.sceneController,
        this.dragState
      )
      this.restoreSelectionAfterDrag(finalRectSelection)
    }
    this.sceneController.onClearPreviewGlyphMetrics?.(
      this.sceneModel.glyph?.glyphId
    )
    this.sceneController.setHoverSelection(new Set())
    this.sceneController.setHoverPathHit(undefined)
    this.sceneModel.alignmentGuides = []
    this.dragCopy = null
    this.updateSelectionTransformBounds()
    this.canvasController.requestUpdate()
  }

  private handleClick(hit: HitTestResult) {
    const glyphId = this.sceneModel.glyph?.glyphId
    if (hit.type === 'point' || hit.type === 'handle') {
      const selectionKey = pointSelectionKey(hit.pointIndex)
      if (this.dragState.pointToggleOnClick) {
        const nextSelection = new Set(this.dragState.initialSelection)
        if (this.dragState.pointToggleOnClick.remove) {
          hit.selection.forEach((key) => nextSelection.delete(key))
        } else {
          nextSelection.add(this.dragState.pointToggleOnClick.selectionKey)
        }
        this.sceneController.setSelection(nextSelection)
      } else {
        this.sceneController.setSelection(
          this.applySelectionMode(new Set([selectionKey]))
        )
      }
      this.sceneController.setSelectedPathHit(undefined)
      this.updateSelectionTransformBounds()
      return
    }

    if (hit.type === 'line-segment' || hit.type === 'curve-segment') {
      if (this.dragState.altKey && hit.type === 'line-segment') {
        const pointRefs = this.sceneModel.glyph?.pointRefs ?? []
        const [startIndex, endIndex] = hit.pathHit.segment.pointIndices
        const startRef = pointRefs[startIndex]
        const endRef = pointRefs[endIndex]
        if (
          glyphId &&
          startRef &&
          endRef &&
          startRef.pathId === endRef.pathId
        ) {
          useStore
            .getState()
            .convertLineSegmentToCurve(
              glyphId,
              startRef.pathId,
              startRef.nodeId,
              endRef.nodeId
            )
          this.sceneController.setSelection(new Set())
          this.sceneController.setSelectedPathHit(undefined)
          return
        }
      }
      this.sceneController.setSelectedPathHit(hit.pathHit)
      this.sceneController.setSelection(
        this.applySelectionMode(getSegmentEndpointSelection(hit))
      )
      this.updateSelectionTransformBounds()
      return
    }

    if (hit.type === 'empty') {
      this.sceneController.setSelection(new Set())
      this.sceneController.setSelectedPathHit(undefined)
      this.updateSelectionTransformBounds()
      this.selectGuide(hit)
      return
    }

    if (hit.type === 'contour-interior') {
      this.sceneController.setSelection(new Set())
      this.sceneController.setSelectedPathHit(undefined)
      this.updateSelectionTransformBounds()
      this.selectGuide(hit)
    }
  }

  private selectGuide(hit: HitTestResult) {
    const guide = this.findGuide(this.dragState.anchorPoint, hit)
    if (guide) {
      this.sceneController.onSelectGuideline?.({
        scope: guide.scope,
        id: guide.id,
        ownerId: guide.ownerId,
      })
    }
  }

  private isStroke(hit: HitTestResult) {
    return (
      hit.type === 'point' &&
      findStrokeOfPoint(getEditableStrokes(this.sceneModel), hit.pointIndex) !==
        undefined
    )
  }

  // What is right below a finger comes before the points around it.
  private preferContour(point: Point, hit: HitTestResult) {
    if (this.pointerType !== 'touch' || this.isStroke(hit)) return hit
    const closer = this.sceneController.hitTestAtPoint(
      point,
      this.sceneController.mouseClickMargin / 2
    )
    return closer.type === 'empty' ? hit : closer
  }

  private handleDoubleClick(hit: HitTestResult) {
    if (this.isStroke(hit)) return
    if (
      (hit.type === 'point' || hit.type === 'handle') &&
      // A finger cannot tell a point from the thin stroke that it ends.
      this.pointerType !== 'touch' &&
      this.sceneModel.glyph?.glyph.path
    ) {
      const idx = hit.pointIndex
      const path = this.sceneModel.glyph.glyph.path
      const pt = getPointByIndex(path, idx)

      if (pt?.type === 'onCurve' && !isOpenContourEndpoint(path, idx)) {
        toggleSmoothFlag(path, idx)
        const pointRef = this.sceneModel.glyph.pointRefs?.[idx]
        const glyphId = this.sceneModel.glyph.glyphId
        if (glyphId && pointRef && this.sceneController.onUpdateNodeType) {
          this.sceneController.onUpdateNodeType(
            glyphId,
            pointRef.pathId,
            pointRef.nodeId,
            pt.smooth ? 'corner' : 'smooth'
          )
        }
        invalidateGlyphPathCache(this.sceneModel.glyph?.glyph)
        this.canvasController.requestUpdate()
      }
      return
    }

    if (hit.type !== 'contour-interior' && hit.type !== 'empty') {
      this.sceneController.setSelectedPathHit(undefined)
      this.sceneController.setSelection(
        this.applySelectionMode(
          getContourSelection(hit, this.sceneModel.glyph?.glyph.path)
        )
      )
      this.updateSelectionTransformBounds()
      this.canvasController.requestUpdate()
      return
    }

    if (hit.type === 'contour-interior') {
      this.sceneController.setSelection(this.applySelectionMode(hit.selection))
      this.sceneController.setSelectedPathHit(undefined)
      this.updateSelectionTransformBounds()
      this.canvasController.requestUpdate()
    }
  }

  private preparePointInteraction(
    hit: Extract<HitTestResult, { type: 'point' | 'handle' }>
  ) {
    const normalizedSelectionKey = pointSelectionKey(hit.pointIndex)
    const currentSelection = new Set(this.sceneController.selection)
    const isAlreadySelected = currentSelection.has(normalizedSelectionKey)

    if (this.dragState.selectionMode === 'replace') {
      if (!isAlreadySelected) {
        this.sceneController.setSelection(new Set([normalizedSelectionKey]))
      }
      this.sceneController.setSelectedPathHit(undefined)
      return
    }

    if (!isAlreadySelected) {
      currentSelection.add(normalizedSelectionKey)
      this.sceneController.setSelection(currentSelection)
      this.sceneController.setSelectedPathHit(undefined)
      return
    }

    this.dragState.pointToggleOnClick = {
      selectionKey: normalizedSelectionKey,
      remove: true,
    }
  }

  private resolveDragMode(hit: HitTestResult): DragMode {
    if (this.dragState.transformHandle) {
      return 'transform-scale'
    }

    if (this.dragState.isInside) {
      return 'point-drag'
    }

    if (this.dragState.altKey && !this.isOfSelection(hit)) {
      return 'rect-select'
    }

    if (hit.type === 'point' || hit.type === 'handle') {
      return 'point-drag'
    }

    if (hit.type === 'line-segment') {
      if (this.shouldDragCurrentSelection(hit.pathHit)) {
        return 'point-drag'
      }
      return isSameSegment(hit.pathHit, this.dragState.initialSelectedPathHit)
        ? 'line-segment-drag'
        : 'rect-select'
    }

    if (hit.type === 'curve-segment') {
      if (this.shouldDragCurrentSelection(hit.pathHit)) {
        return 'point-drag'
      }
      return isSameSegment(hit.pathHit, this.dragState.initialSelectedPathHit)
        ? 'curve-segment-drag'
        : 'curve-segment-deform'
    }

    return 'rect-select'
  }

  private beginResolvedMode(event: ToolEvent) {
    void event
    const hit: HitTestResult = this.dragState.isInside
      ? { type: 'empty', selection: new Set() }
      : this.dragState.pendingHit
    const path = this.sceneModel.glyph?.glyph.path

    if (this.dragState.mode === 'rect-select') {
      this.sceneController.setSelectedPathHit(undefined)
      this.sceneModel.selectionTransformBounds = undefined
      this.updateRectSelection()
      return
    }

    if (!path) {
      return
    }

    if (this.dragState.mode === 'transform-scale') {
      const baseSelection = new Set(this.sceneController.selection)
      this.dragState.selectionToRestore = new Set(baseSelection)
      this.dragState.activePointIndices = expandPointIndicesForMove(
        path,
        buildPointSelectionFromSelection(baseSelection)
      )
      this.dragState.pathSnapshot = capturePointSnapshot(
        path,
        this.dragState.activePointIndices
      )
      this.strokeKeeping = StrokeKeepingDrag.start(
        this.sceneModel.glyph,
        this.dragState.pathSnapshot,
        () => this.getDraggedPath(),
        (shownPath) => this.showMovedPoints(shownPath)
      )
      this.sceneController.setSelectedPathHit(undefined)
      return
    }

    if (this.dragState.mode === 'point-drag') {
      const baseSelection = new Set(this.sceneController.selection)
      this.dragState.selectionToRestore = new Set(baseSelection)
      // A modifier adds the handle to the selection, which is often its node.
      const isNewHandle =
        hit.type === 'handle' &&
        !this.dragState.initialSelection.has(pointSelectionKey(hit.pointIndex))
      const activePointIndices = isNewHandle
        ? [hit.pointIndex]
        : withWholeShapes(
            expandPointIndicesForMove(
              path,
              buildPointSelectionFromSelection(baseSelection)
            ),
            this.sceneModel,
            this.sceneController.selection
          )
      this.dragState.activePointIndices = activePointIndices
      const shapes = readWholeSelection(
        this.sceneModel,
        this.sceneController.selection
      )
      this.draggedShapes = shapes.isOnlyWhole && !isNewHandle ? shapes : null
      const linkedHandle = getLinkedHandleDrag(path, hit)
      this.gapFinder = startGapFinder(this.sceneModel.glyph, activePointIndices)
      this.dragState.linkedHandle =
        linkedHandle && !activePointIndices.includes(linkedHandle.anchorIndex)
          ? linkedHandle
          : undefined
      const nodeIndices =
        hit.type === 'handle' && activePointIndices.length === 1
          ? findHandleNodeIndices(path, hit.pointIndex)
          : []
      this.dragState.handleNodeIndices =
        nodeIndices.length > 0 ? nodeIndices : undefined
      this.dragState.pathSnapshot = capturePointSnapshot(path, [
        ...this.dragState.activePointIndices,
        ...nodeIndices,
        ...(this.dragState.linkedHandle
          ? [
              this.dragState.linkedHandle.anchorIndex,
              this.dragState.linkedHandle.oppositeHandleIndex,
            ]
          : []),
      ])
      this.startShaping()
      this.sceneController.setSelectedPathHit(undefined)
      this.dragState.pointToggleOnClick = undefined
      return
    }

    if (hit.type !== 'line-segment' && hit.type !== 'curve-segment') {
      return
    }

    this.dragState.activePointIndices = expandPointIndicesForMove(
      path,
      hit.pathHit.segment.pointIndices
    )
    this.dragState.pathSnapshot = capturePointSnapshot(
      path,
      this.dragState.activePointIndices
    )

    if (
      this.dragState.mode === 'line-segment-drag' ||
      this.dragState.mode === 'curve-segment-drag'
    ) {
      this.startShaping()
      this.sceneController.setSelectedPathHit(hit.pathHit)
      return
    }

    this.sceneController.setSelectedPathHit(undefined)
  }

  private startShaping() {
    this.shapeKeeping = startDragShaping(
      this.sceneModel.glyph,
      this.dragState.activePointIndices,
      this.sceneController.selection
    )
  }

  private get marqueeRect() {
    const { anchorPoint, currentPoint } = this.dragState
    return {
      xMin: Math.min(anchorPoint.x, currentPoint.x),
      yMin: Math.min(anchorPoint.y, currentPoint.y),
      xMax: Math.max(anchorPoint.x, currentPoint.x),
      yMax: Math.max(anchorPoint.y, currentPoint.y),
    }
  }

  private updateRectSelection() {
    const selection = this.getMarqueeSelection()
    if (!selection) {
      return
    }

    this.sceneModel.selectionRect = {
      ...this.marqueeRect,
      owner: 'pointer' as const,
    }
    this.sceneController.previewSelection(selection)
    this.sceneModel.selectionTransformBounds = undefined
  }

  private getMarqueeSelection(): Set<string> | undefined {
    const path = this.sceneModel.glyph?.glyph.path
    if (!path) {
      return undefined
    }
    const touched =
      this.dragState.takesWhole &&
      selectTouched(
        this.sceneModel,
        this.marqueeRect,
        this.dragState.initialSelection,
        this.dragState.selectionMode
      )
    return (
      touched ||
      this.applySelectionMode(
        getIndexedPointSelectionInRect(path.iterPoints(), this.marqueeRect)
      )
    )
  }

  private updatePreviewGlyphMetrics(path: {
    getControlBounds?(): { xMin: number; xMax: number } | undefined
  }) {
    const glyphId = this.sceneModel.glyph?.glyphId
    const metrics = getPreviewGlyphMetrics(
      path,
      this.sceneModel.glyph?.glyph.xAdvance
    )
    if (!glyphId || !metrics) {
      return
    }

    this.sceneController.onPreviewGlyphMetrics?.(glyphId, {
      ...metrics,
      vertical: getShownBearings(this.sceneModel.glyph) ?? undefined,
    })
  }

  private restoreSelectionAfterDrag(finalRectSelection?: Set<string>) {
    if (this.dragState.mode === 'rect-select') {
      this.sceneController.setSelection(finalRectSelection ?? new Set())
      // Without a mouse there may be no Alt key.
      if (this.pointerType !== 'mouse' && !this.dragState.takesWhole) {
        offerTouched(this.sceneModel, this.marqueeRect)
      }
      return
    }

    if (this.dragState.mode === 'point-drag') {
      if (this.dragState.selectionToRestore.size > 0) {
        this.sceneController.setSelection(
          new Set(this.dragState.selectionToRestore)
        )
        return
      }

      if (
        this.dragState.pendingHit.type === 'point' ||
        this.dragState.pendingHit.type === 'handle'
      ) {
        this.sceneController.setSelection(
          new Set([pointSelectionKey(this.dragState.pendingHit.pointIndex)])
        )
        return
      }

      this.sceneController.setSelection(
        new Set(this.dragState.initialSelection)
      )
      return
    }

    if (
      (this.dragState.mode === 'line-segment-drag' ||
        this.dragState.mode === 'curve-segment-drag') &&
      this.sceneController.selectedPathHit
    ) {
      this.sceneController.setSelectedPathHit(
        this.sceneController.selectedPathHit
      )
    }
  }

  private isOnTurnKnob(event: ToolEvent) {
    const point = this.localPoint(event)
    const isTouch = event.pointerType === 'touch'
    const handle = this.findTransformHandle(point, isTouch)
    const place = this.sceneModel.selectionTransformBounds?.handles.find(
      ({ id }) => id === handle
    )
    return isOnTurnKnob(
      this.sceneModel,
      this.canvasController,
      point,
      isTouch,
      Math.min(
        this.strokeEditing.getHandleDistance(point),
        place ? distance(place, point) : Infinity
      )
    )
  }

  private findTransformHandle(point: Point, isTouch: boolean) {
    return getTransformHandleAtPoint(
      point,
      this.sceneModel.selectionTransformBounds,
      this.canvasController.magnification,
      isTouch ? 14 : undefined
    )
  }

  // A menu that opens there is about all that was selected.
  private isPressOnSelection() {
    const {
      anchorPoint,
      initialSelectedPathHit,
      initialSelection,
      pendingHit: hit,
      transformHandle,
    } = this.dragState
    const isSelected =
      hit.type === 'point' || hit.type === 'handle'
        ? initialSelection.has(pointSelectionKey(hit.pointIndex))
        : (hit.type === 'line-segment' || hit.type === 'curve-segment') &&
          (isSameSegment(hit.pathHit, initialSelectedPathHit) ||
            [...getSegmentEndpointSelection(hit)].every((key) =>
              initialSelection.has(key)
            ))
    return (
      Boolean(transformHandle) ||
      isSelected ||
      isGrabbingInside(
        this.sceneModel,
        initialSelection,
        this.canvasController,
        anchorPoint,
        hit,
        this.sceneController.mouseClickMargin
      )
    )
  }

  // With Alt, a drag from anything else starts a marquee.
  private isOfSelection(hit: HitTestResult) {
    if (hit.type === 'line-segment' || hit.type === 'curve-segment') {
      return (
        this.shouldDragCurrentSelection(hit.pathHit) ||
        isSameSegment(hit.pathHit, this.dragState.initialSelectedPathHit)
      )
    }
    return hit.type === 'point'
      ? this.isStroke(hit) ||
          this.sceneController.selection.has(pointSelectionKey(hit.pointIndex))
      : hit.type === 'handle'
  }

  private shouldDragCurrentSelection(pathHit: PathHitInfo) {
    if (!this.sceneController.selection.size) {
      return false
    }
    const selectedPointIndices = new Set(
      buildPointSelectionFromSelection(this.sceneController.selection)
    )
    return pathHit.segment.pointIndices.some((index) =>
      selectedPointIndices.has(index)
    )
  }

  private updateLinkedSmoothHandle(
    path: {
      setPoint?(
        index: number,
        point: { x: number; y: number; type?: string; smooth?: boolean }
      ): void
      getPoint?(index: number): Point
      coordinates?: Float64Array
    },
    dx: number,
    dy: number
  ) {
    const nextPosition = getLinkedSmoothHandlePosition(
      this.dragState.linkedHandle,
      this.dragState.pathSnapshot,
      dx,
      dy
    )
    const linkedHandle = this.dragState.linkedHandle
    if (!nextPosition || !linkedHandle) {
      return
    }

    updatePointPosition(path, {
      index: linkedHandle.oppositeHandleIndex,
      x: nextPosition.x,
      y: nextPosition.y,
    })
  }

  private applySelectionMode(
    selection: Set<string>,
    selectionMode: PointerSelectionMode = this.dragState.selectionMode
  ) {
    return applyPointerSelectionMode(
      selectWholeStrokes(getEditableStrokes(this.sceneModel), selection),
      this.dragState.initialSelection,
      selectionMode
    )
  }

  private updateSelectionTransformBounds() {
    if (this.sceneModel.activeToolIdentifier !== 'pointer') {
      this.sceneModel.selectionTransformBounds = undefined
      return
    }

    const path = this.sceneModel.glyph?.glyph.path
    if (!path?.getPoint || this.sceneController.selectedPathHit) {
      this.sceneModel.selectionTransformBounds = undefined
      return
    }

    const selectedPointIndices = buildPointSelectionFromSelection(
      this.sceneController.selection
    )
    this.sceneModel.selectionTransformBounds = buildSelectionBox(
      this.sceneModel,
      selectedPointIndices
    )
  }

  private updateTransformScale(
    path: {
      setPoint?(
        index: number,
        point: { x: number; y: number; type?: string; smooth?: boolean }
      ): void
      getPoint?(index: number): Point
    },
    currentPoint: { x: number; y: number },
    { altKey, shiftKey }: ToolEvent
  ) {
    const handle = this.dragState.transformHandle
    const bounds = this.dragState.transformBounds
    if (!handle || !bounds) {
      return
    }

    const updates = getTransformScaleUpdate({
      activePointIndices: this.dragState.activePointIndices,
      altKey,
      bounds,
      currentPoint,
      handle,
      isProportional: shiftKey,
      pathSnapshot: this.dragState.pathSnapshot,
    })
    if (this.strokeKeeping) {
      this.strokeKeeping.show(updates)
      return
    }
    for (const update of updates) {
      updatePointPosition(path, {
        index: update.index,
        x: update.x,
        y: update.y,
      })
    }
  }
}
