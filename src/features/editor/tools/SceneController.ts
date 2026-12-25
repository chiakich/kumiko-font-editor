// 場景控制器 - 管理編輯狀態和互動

import { Bezier } from 'bezier-js'
import type { GuidelineRef } from '@/domain'
import type { PreviewMetrics } from '@/store/types'
import type { CanvasController } from '@/sceneView/CanvasController'
import type { PathHitInfo, Point, SceneModel } from '@/sceneView/SceneView'
import {
  getOnCurveContourPointSelection,
  parsePointSelection,
  pointSelectionKey,
} from '@/lib/glyph/glyphSelection'
import { isContourLocked, isPointLocked } from '@/lib/glyph/lockedContours'
import {
  findStrokeOfPoint,
  getEditableStrokes,
  listStrokeKeys,
  selectWholeStrokes,
} from '@/lib/strokes/shownStrokes'
import { PointerTool } from '@/features/editor/tools/PointerTool'
import type { HitTestResult } from '@/features/editor/tools/hitTestResult'
import { PenTool } from '@/features/editor/tools/PenTool'
import { BrushTool } from '@/features/editor/tools/BrushTool'
import { HandTool } from '@/features/editor/tools/HandTool'
import { TextTool } from '@/features/editor/tools/TextTool'
import { EllipseTool, RectangleTool } from '@/features/editor/tools/ShapeTool'
import { StrokeTool } from '@/features/editor/strokes/StrokeTool'
import { KnifeTool } from '@/features/editor/tools/KnifeTool'
import {
  isDrawingTool,
  notePen,
  tellOfHeldFinger,
  usePenInput,
} from '@/features/editor/tools/penInput'
import { TouchGesture } from '@/features/editor/tools/touchGesture'
import { MeasureTool } from '@/features/editor/measure/MeasureTool'
import { TracingImageTool } from '@/features/editor/tools/TracingImageTool'
import type { BaseTool, ToolEvent } from '@/features/editor/tools/BaseTool'
import type { TracingBox } from '@/lib/tracingImage/placement'

export interface SceneControllerOptions {
  canvasController: CanvasController
  model: SceneModel
  onSelectionChange?: (selection: Set<string>) => void
  onSelectedPathHitChange?: (pathHit?: PathHitInfo) => void
  onUpdateNodePosition?: (
    glyphId: string,
    pathId: string,
    nodeId: string,
    newPos: { x: number; y: number }
  ) => void
  onCommitNodePositions?: (
    glyphId: string,
    updates: Array<{
      pathId: string
      nodeId: string
      newPos: { x: number; y: number }
    }>
  ) => void
  onUpdateNodeType?: (
    glyphId: string,
    pathId: string,
    nodeId: string,
    type: 'corner' | 'smooth'
  ) => void
  onPreviewGlyphMetrics?: (glyphId: string, metrics: PreviewMetrics) => void
  onClearPreviewGlyphMetrics?: (glyphId?: string) => void
  onSelectGuideline?: (guide: GuidelineRef | null) => void
  onMoveGuideline?: (
    glyphId: string,
    guide: GuidelineRef,
    place: { x: number; y: number }
  ) => void
  onMoveTracingImage?: (box: TracingBox) => void
}

type IndexedPoint = Point & { index: number }

interface TouchInput extends Point {
  id: number
  source: PointerEvent
}

const MOUSE_CLICK_MARGIN = 10
const TOUCH_CLICK_MARGIN = 22
const MULTI_TAP_MS = 400
// Mouse and pen presses further apart than this are separate clicks.
const CLICK_SLOP = 4

export const getClickSlop = ({ pointerType }: PointerEvent) =>
  pointerType === 'touch' ? TOUCH_CLICK_MARGIN : CLICK_SLOP

export class SceneController {
  canvasController: CanvasController
  sceneModel: SceneModel

  selection: Set<string> = new Set()
  hoverSelection: Set<string> = new Set()
  selectedPathHit?: PathHitInfo
  hoverPathHit?: PathHitInfo

  mouseClickMargin = MOUSE_CLICK_MARGIN

  private tools: Map<string, BaseTool> = new Map()
  private activeTool: BaseTool | null = null
  activeToolIdentifier = 'pointer'
  private _eventStream: EventStreamImpl | null = null
  private readonly boundHandlePointerDown = this.handlePointerDown.bind(this)
  private readonly boundHandlePointerMove = this.handlePointerMove.bind(this)
  private readonly boundHandlePointerUp = this.handlePointerUp.bind(this)
  private readonly boundHandlePointerLeave = this.handlePointerLeave.bind(this)
  private readonly boundHandleDoubleClick = this.handleDoubleClick.bind(this)
  private readonly boundPreventScribble = (event: TouchEvent) => {
    const touches = [...event.touches] as Array<Touch & { touchType?: string }>
    // Scribble on an iPad would keep quick strokes to itself. The palm can be
    // the first touch.
    if (touches.some(({ touchType }) => touchType === 'stylus')) {
      event.preventDefault()
    }
  }
  private readonly boundPreventContextMenu = (event: MouseEvent) => {
    event.preventDefault()
    // The side button of a pen is easily pressed in the middle of a stroke.
    if (
      this.isPenDown &&
      this.isDragging &&
      isDrawingTool(this.activeToolIdentifier) &&
      !event.ctrlKey
    ) {
      event.stopImmediatePropagation()
      return
    }
    // On a Mac, Ctrl and a press open the menu, which leaves nothing to drag.
    if (event.ctrlKey) this.endPress()
  }
  private onSelectionChange: SceneControllerOptions['onSelectionChange']
  private onSelectedPathHitChange: SceneControllerOptions['onSelectedPathHitChange']
  onUpdateNodePosition: SceneControllerOptions['onUpdateNodePosition']
  onCommitNodePositions: SceneControllerOptions['onCommitNodePositions']
  onUpdateNodeType: SceneControllerOptions['onUpdateNodeType']
  onPreviewGlyphMetrics: SceneControllerOptions['onPreviewGlyphMetrics']
  onClearPreviewGlyphMetrics: SceneControllerOptions['onClearPreviewGlyphMetrics']
  onSelectGuideline: SceneControllerOptions['onSelectGuideline']
  onMoveGuideline: SceneControllerOptions['onMoveGuideline']
  onMoveTracingImage: SceneControllerOptions['onMoveTracingImage']
  private activePointerId: number | null = null
  private isPenDown = false
  private isTouchDrawing = false
  private finishing: Promise<void> = Promise.resolve()
  // Where a finger that must not draw was last.
  private panningFrom: Point | null = null
  private lastTap:
    | (Point & { time: number; count: number; target: string })
    | null = null
  private readonly touchGesture = new TouchGesture<TouchInput>({
    onPinch: (from, to) => this.canvasController.pinch(from, to),
    onDragStart: (input) => {
      if (!this.isFingerHeldBack) return this.startTool(input.source)
      this.panningFrom = input
    },
    onDragMove: (input) => {
      if (!this.panningFrom) return this.pushToTool(input.source)
      const { x, y } = this.panningFrom
      this.canvasController.panBy(input.x - x, input.y - y)
      this.panningFrom = input
    },
    onDragEnd: ({ source }) => {
      if (!this.panningFrom) return this.finishTool(source)
      this.panningFrom = null
      tellOfHeldFinger(source.timeStamp)
    },
  })

  constructor(options: SceneControllerOptions) {
    this.canvasController = options.canvasController
    this.sceneModel = options.model
    this.onSelectionChange = options.onSelectionChange
    this.onSelectedPathHitChange = options.onSelectedPathHitChange
    this.onUpdateNodePosition = options.onUpdateNodePosition
    this.onCommitNodePositions = options.onCommitNodePositions
    this.onUpdateNodeType = options.onUpdateNodeType
    this.onPreviewGlyphMetrics = options.onPreviewGlyphMetrics
    this.onClearPreviewGlyphMetrics = options.onClearPreviewGlyphMetrics
    this.onSelectGuideline = options.onSelectGuideline
    this.onMoveGuideline = options.onMoveGuideline
    this.onMoveTracingImage = options.onMoveTracingImage

    this.tools.set(
      'pointer',
      new PointerTool(this.canvasController, this, this.sceneModel)
    )
    this.tools.set(
      'pen',
      new PenTool(this.canvasController, this, this.sceneModel)
    )
    this.tools.set(
      'stroke',
      new StrokeTool(this.canvasController, this, this.sceneModel)
    )
    this.tools.set(
      'brush',
      new BrushTool(this.canvasController, this, this.sceneModel)
    )
    this.tools.set(
      'shape-rect',
      new RectangleTool(this.canvasController, this, this.sceneModel)
    )
    this.tools.set(
      'shape-ellipse',
      new EllipseTool(this.canvasController, this, this.sceneModel)
    )
    this.tools.set(
      'knife',
      new KnifeTool(this.canvasController, this, this.sceneModel)
    )
    this.tools.set(
      'ruler',
      new MeasureTool(this.canvasController, this, this.sceneModel)
    )
    this.tools.set(
      'hand',
      new HandTool(this.canvasController, this, this.sceneModel)
    )
    this.tools.set(
      'text',
      new TextTool(this.canvasController, this, this.sceneModel)
    )
    this.tools.set(
      'tracing',
      new TracingImageTool(this.canvasController, this, this.sceneModel)
    )

    this.sceneModel.activeToolIdentifier = 'pointer'
    this.setActiveTool('pointer')
    this.bindEvents()
  }

  setActiveTool(toolName: string) {
    if (this.activeTool) {
      this.activeTool.deactivate()
    }
    this.lastTap = null

    this.sceneModel.selectionRect = undefined
    this.sceneModel.selectionTransformBounds = undefined
    this.setHoverSelection(new Set())
    this.setHoverPathHit(undefined)
    this.sceneModel.hoveredGuideline = null

    this.activeTool = this.tools.get(toolName) || null
    if (this.activeTool) {
      this.activeToolIdentifier = toolName
      this.sceneModel.activeToolIdentifier = toolName
      this.activeTool.activate()
    }
    this.canvasController.requestUpdate()
  }

  setSelection(points: Set<string>) {
    this.previewSelection(points)
    this.onSelectionChange?.(this.selection)
  }

  previewSelection(points: Set<string>) {
    const selection = selectWholeStrokes(
      getEditableStrokes(this.sceneModel),
      this.withoutLocked(points)
    )
    this.selection = new Set(selection)
    this.sceneModel.selection = new Set(selection)
  }

  private withoutLocked(points: Set<string>) {
    const locked = parsePointSelection(points).filter((index) =>
      isPointLocked(this.sceneModel, index)
    )
    if (locked.length === 0) return points
    const kept = new Set(points)
    locked.forEach((index) => kept.delete(pointSelectionKey(index)))
    return kept
  }

  setHoverSelection(selection: Set<string>) {
    this.hoverSelection = new Set(selection)
    this.sceneModel.hoverSelection = new Set(selection)
  }

  setSelectedPathHit(pathHit?: PathHitInfo) {
    this.selectedPathHit = pathHit
    this.sceneModel.selectedPathHit = pathHit
    this.onSelectedPathHitChange?.(pathHit)
  }

  setHoverPathHit(pathHit?: PathHitInfo) {
    this.hoverPathHit = pathHit
    this.sceneModel.hoverPathHit = pathHit
  }

  endPress() {
    if (this._eventStream && !this._eventStream.done_) {
      this._eventStream.isForMenu = true
      this._eventStream.end()
      this._eventStream = null
      this.activePointerId = null
      this.lastTap = null
    }
  }

  get isDragging() {
    return this.activePointerId !== null
  }

  private get isFingerHeldBack() {
    return (
      usePenInput.getState().hasPen && isDrawingTool(this.activeToolIdentifier)
    )
  }

  private bindEvents() {
    const canvas = this.canvasController.canvas
    canvas.addEventListener('pointerdown', this.boundHandlePointerDown)
    canvas.addEventListener('pointermove', this.boundHandlePointerMove)
    canvas.addEventListener('pointerup', this.boundHandlePointerUp)
    canvas.addEventListener('pointercancel', this.boundHandlePointerUp)
    canvas.addEventListener('pointerleave', this.boundHandlePointerLeave)
    canvas.addEventListener('dblclick', this.boundHandleDoubleClick)
    canvas.addEventListener('contextmenu', this.boundPreventContextMenu)
    canvas.addEventListener('touchmove', this.boundPreventScribble, {
      passive: false,
    })
  }

  destroy() {
    const canvas = this.canvasController.canvas
    canvas.removeEventListener('pointerdown', this.boundHandlePointerDown)
    canvas.removeEventListener('pointermove', this.boundHandlePointerMove)
    canvas.removeEventListener('pointerup', this.boundHandlePointerUp)
    canvas.removeEventListener('pointercancel', this.boundHandlePointerUp)
    canvas.removeEventListener('pointerleave', this.boundHandlePointerLeave)
    canvas.removeEventListener('dblclick', this.boundHandleDoubleClick)
    canvas.removeEventListener('contextmenu', this.boundPreventContextMenu)
    canvas.removeEventListener('touchmove', this.boundPreventScribble)
    this.touchGesture.reset()
    this._eventStream?.end()
    this._eventStream = null
    this.activePointerId = null
  }

  private handlePointerLeave() {
    if (!this.sceneModel.hoveredGuideline && !this.sceneModel.pointer) return
    this.sceneModel.pointer = null
    this.sceneModel.hoveredGuideline = null
    this.canvasController.requestUpdate()
  }

  private handlePointerDown(event: PointerEvent) {
    if (event.pointerType === 'pen') notePen(event.timeStamp)
    // Neither the eraser end of a pen (5) nor its side button (2) draws.
    if (!this.activeTool || event.button !== 0) return
    const isTouch = event.pointerType === 'touch'
    if (isTouch) {
      event.preventDefault()
      this.sceneModel.pointer = null
      // A palm must not end the stroke of a pen or mouse.
      if (this.activePointerId !== null && !this.touchGesture.isActive) return
      this.mouseClickMargin = TOUCH_CLICK_MARGIN
      this.canvasController.canvas.setPointerCapture(event.pointerId)
      this.canvasController.isTouching = true
      this.touchGesture.down(this.touchInputOf(event))
    } else if (
      event.isPrimary &&
      (this.activePointerId === null ||
        (event.pointerType === 'pen' && this.touchGesture.isActive))
    ) {
      event.preventDefault()
      const isPalmDown = this.isTouchDrawing
      if (isPalmDown) this.endTool({ isCancelled: true })
      this.touchGesture.reset()
      this.panningFrom = null
      this.canvasController.isTouching = false
      this.mouseClickMargin = MOUSE_CLICK_MARGIN
      this.canvasController.canvas.setPointerCapture(event.pointerId)
      this.isPenDown = event.pointerType === 'pen'
      if (isPalmDown) {
        // What the palm began has to be over first.
        this.activePointerId = event.pointerId
        void this.finishing.then(() => {
          if (this.activePointerId !== event.pointerId) return
          this.activePointerId = null
          this.startTool(event)
        })
      } else {
        this.startTool(event)
      }
    }
  }

  private handlePointerMove(event: PointerEvent) {
    if (event.pointerType === 'pen') notePen(event.timeStamp)
    if (!this.activeTool) return
    this.sceneModel.pointer =
      event.pointerType === 'touch' ? null : { x: event.pageX, y: event.pageY }

    if (event.pointerType === 'touch') {
      event.preventDefault()
      for (const pointerEvent of coalescedEventsOf(event)) {
        this.touchGesture.move(this.touchInputOf(pointerEvent))
      }
    } else if (this._eventStream && !this._eventStream.done_) {
      if (event.pointerId !== this.activePointerId) return
      event.preventDefault()
      coalescedEventsOf(event).forEach((item) => this.pushToTool(item))
    } else {
      this.mouseClickMargin = MOUSE_CLICK_MARGIN
      this.activeTool.handleHover(this.pointerEventToToolEvent(event))
    }
  }

  private handlePointerUp(event: PointerEvent) {
    if (event.pointerType === 'touch') {
      event.preventDefault()
      const input = this.touchInputOf(event)
      if (event.type === 'pointercancel') {
        this.touchGesture.cancel(input)
      } else {
        this.touchGesture.up(input)
      }
      this.canvasController.isTouching = this.touchGesture.isActive
    } else if (event.pointerId === this.activePointerId) {
      event.preventDefault()
      this.finishTool(event)
    }
    if (this.canvasController.canvas.hasPointerCapture(event.pointerId)) {
      this.canvasController.canvas.releasePointerCapture(event.pointerId)
    }
  }

  private touchInputOf(event: PointerEvent): TouchInput {
    return {
      id: event.pointerId,
      x: event.pageX,
      y: event.pageY,
      source: event,
    }
  }

  private startTool(event: PointerEvent) {
    // A tool that is still finishing would mix two strokes.
    if (!this.activeTool || this.activePointerId !== null) return
    this.activePointerId = event.pointerId
    this.isTouchDrawing = event.pointerType === 'touch'
    this._eventStream = new EventStreamImpl()
    this.finishing = this.activeTool
      .handleDrag(this._eventStream, {
        ...this.pointerEventToToolEvent(event),
        myTapCount: this.countTap(event),
      })
      .catch(console.error)
  }

  private pushToTool(event: PointerEvent) {
    if (event.pointerId !== this.activePointerId) return
    if (
      this.lastTap &&
      distance(this.lastTap, { x: event.pageX, y: event.pageY }) > CLICK_SLOP
    ) {
      this.lastTap = null
    }
    this._eventStream?.push(this.pointerEventToToolEvent(event))
  }

  private finishTool(event: PointerEvent) {
    if (event.pointerId !== this.activePointerId) return
    const isCancelled = event.type === 'pointercancel'
    if (isCancelled) {
      // Its position means nothing, so the stroke ends at the last move.
      this.lastTap = null
    } else {
      this.pushToTool(event)
    }
    // A tablet takes a touch back when it turns out to be the palm.
    this.endTool({ isCancelled: isCancelled && this.isTouchDrawing })
  }

  private endTool({ isCancelled }: { isCancelled: boolean }) {
    if (this._eventStream) this._eventStream.isCancelled = isCancelled
    this._eventStream?.end()
    this._eventStream = null
    this.activePointerId = null
    this.isTouchDrawing = false
    this.isPenDown = false
  }

  // Pointer events always report a click count of zero.
  private countTap(event: PointerEvent) {
    const { pageX: x, pageY: y, timeStamp: time } = event
    const slop = getClickSlop(event)
    const target = this.tapTargetAt(event)
    const isRepeat =
      this.lastTap !== null &&
      time - this.lastTap.time < MULTI_TAP_MS &&
      distance(this.lastTap, { x, y }) <= slop &&
      this.lastTap.target === target
    const count = isRepeat && this.lastTap ? this.lastTap.count + 1 : 1
    this.lastTap = { x, y, time, count, target }
    return count
  }

  private tapTargetAt(event: PointerEvent) {
    const point = this.localPoint(event)
    const hit = this.hitTestAtPoint(
      {
        x: point.x - (this.sceneModel.glyph?.x ?? 0),
        y: point.y - (this.sceneModel.glyph?.y ?? 0),
      },
      this.mouseClickMargin
    )
    const target =
      'pointIndex' in hit
        ? hit.pointIndex
        : 'pathHit' in hit
          ? hit.pathHit.segment.key
          : ''
    return `${this.sceneModel.glyph?.glyphId ?? ''}|${hit.type}|${target}`
  }

  private handleDoubleClick() {
    // handled in mousedown via detail
  }

  private pointerEventToToolEvent(event: PointerEvent): ToolEvent {
    const rect = this.canvasController.canvas.getBoundingClientRect()
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
      pageX: event.pageX,
      pageY: event.pageY,
      detail: event.detail,
      // Lifting a pen always counts as no pressure.
      pressure: event.type === 'pointerup' ? undefined : event.pressure,
      time: event.timeStamp,
      pointerType: event.pointerType,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      shiftKey: event.shiftKey,
      metaKey: event.metaKey,
      preventDefault: () => event.preventDefault(),
    }
  }

  localPoint(event: { pageX: number; pageY: number }): {
    x: number
    y: number
  } {
    return this.canvasController.localPoint({ x: event.pageX, y: event.pageY })
  }

  hitTestAtPoint(
    point: { x: number; y: number },
    size: number,
    currentSelection: Set<string> = this.selection
  ): HitTestResult {
    const glyph = this.sceneModel.glyph
    const path = glyph?.glyph.path
    if (!path) {
      return { type: 'empty', selection: new Set() }
    }
    const threshold = size / this.canvasController.magnification
    const selectedPointHit = this.findPointHit(
      point,
      threshold,
      currentSelection,
      path
    )
    if (selectedPointHit) {
      return selectedPointHit
    }

    const anyPointHit = this.findPointHit(point, threshold, undefined, path)
    if (anyPointHit) {
      return anyPointHit
    }

    const pathHit = this.pathHitAtPoint(point, size)
    const strokeHit = this.strokeHitOfContour(pathHit?.segment.contourIndex)
    if (strokeHit) {
      return strokeHit
    }
    if (pathHit) {
      return {
        type:
          pathHit.segment.type === 'line' ? 'line-segment' : 'curve-segment',
        pathHit,
        selection: new Set(),
      }
    }

    const contourInterior = this.contourSelectionAtPoint(point)
    if (contourInterior) {
      return (
        this.strokeHitOfContour(contourInterior.contourIndex) ?? contourInterior
      )
    }

    return { type: 'empty', selection: new Set() }
  }

  // A press on a stroke is meant for all of it.
  private strokeHitOfContour(
    contourIndex: number | undefined
  ): Extract<HitTestResult, { type: 'point' | 'handle' }> | null {
    const stroke = getEditableStrokes(this.sceneModel).find(
      (shown) => shown.contourIndex === contourIndex
    )
    return stroke
      ? {
          type: 'point',
          pointIndex: stroke.firstPoint,
          selection: new Set(listStrokeKeys(stroke)),
        }
      : null
  }

  selectionAtPoint(
    point: { x: number; y: number },
    size: number,
    currentSelection: Set<string>
  ): { selection: Set<string>; pathHit?: PathHitInfo } {
    const hit = this.hitTestAtPoint(point, size, currentSelection)
    if (hit.type === 'line-segment' || hit.type === 'curve-segment') {
      return { selection: hit.selection, pathHit: hit.pathHit }
    }
    return { selection: hit.selection }
  }

  pathHitAtPoint(
    point: { x: number; y: number },
    size: number
  ): PathHitInfo | null {
    const glyph = this.sceneModel.glyph
    const path = glyph?.glyph.path
    if (!path?.iterContourSegments) {
      return null
    }

    const threshold = size / this.canvasController.magnification
    let bestHit: PathHitInfo | null = null
    let bestDistance = Number.POSITIVE_INFINITY

    for (
      let contourIndex = 0;
      contourIndex < path.numContours;
      contourIndex += 1
    ) {
      if (isContourLocked(this.sceneModel, contourIndex)) continue
      for (const segment of path.iterContourSegments(contourIndex)) {
        const nearest = this.nearestPointOnSegment(point, segment.points)
        if (
          !nearest ||
          nearest.distance > threshold ||
          nearest.distance >= bestDistance
        ) {
          continue
        }

        bestDistance = nearest.distance
        bestHit = {
          segment: {
            points: segment.points,
            pointIndices: segment.pointIndices,
            type: segment.type,
            contourIndex,
            key: this.segmentKey(contourIndex, segment.pointIndices),
          },
          x: nearest.point.x,
          y: nearest.point.y,
        }
      }
    }

    return bestHit
  }

  private contourSelectionAtPoint(point: {
    x: number
    y: number
  }): Extract<HitTestResult, { type: 'contour-interior' }> | null {
    const path = this.sceneModel.glyph?.glyph.path
    if (
      !path ||
      !this.canvasController.context ||
      !path.contourInfo ||
      !path.contourToPath2D
    ) {
      return null
    }

    for (
      let contourIndex = path.numContours - 1;
      contourIndex >= 0;
      contourIndex -= 1
    ) {
      if (isContourLocked(this.sceneModel, contourIndex)) continue
      const contourPath = path.contourToPath2D(contourIndex)
      if (
        !this.canvasController.context.isPointInPath(
          contourPath,
          point.x,
          point.y
        )
      ) {
        continue
      }

      const selection = new Set<string>()
      const contourSelection = getOnCurveContourPointSelection(
        path,
        contourIndex
      )
      for (const key of contourSelection) {
        selection.add(key)
      }

      return { type: 'contour-interior', contourIndex, selection }
    }

    return null
  }

  private findPointHit(
    point: { x: number; y: number },
    threshold: number,
    selection: Set<string> | undefined,
    path: { iterPoints(): Generator<IndexedPoint, void> }
  ): Extract<HitTestResult, { type: 'point' | 'handle' }> | null {
    const strokes = getEditableStrokes(this.sceneModel)
    const isHidden = (index: number) =>
      isPointLocked(this.sceneModel, index) ||
      (strokes.length > 0 && findStrokeOfPoint(strokes, index) !== undefined)
    if (selection?.size) {
      for (const index of parsePointSelection(selection)) {
        if (isHidden(index)) continue
        const hitPoint = this.getPointByIndex(path, index)
        if (!hitPoint) continue
        if (distance(point, hitPoint) <= threshold) {
          return {
            type: hitPoint.type === 'onCurve' ? 'point' : 'handle',
            pointIndex: hitPoint.index,
            selection: new Set([pointSelectionKey(hitPoint.index)]),
          }
        }
      }
    }

    let nearest: IndexedPoint | null = null
    let nearestDistance = Number.POSITIVE_INFINITY
    for (const hitPoint of path.iterPoints()) {
      const hitDistance = distance(point, hitPoint)
      if (
        hitDistance <= threshold &&
        hitDistance < nearestDistance &&
        !isHidden(hitPoint.index)
      ) {
        nearest = hitPoint
        nearestDistance = hitDistance
      }
    }
    return nearest
      ? {
          type: nearest.type === 'onCurve' ? 'point' : 'handle',
          pointIndex: nearest.index,
          selection: new Set([pointSelectionKey(nearest.index)]),
        }
      : null
  }

  private nearestPointOnSegment(
    point: { x: number; y: number },
    points: { x: number; y: number }[]
  ): { point: { x: number; y: number }; distance: number } | null {
    if (points.length < 2) {
      return null
    }
    if (points.length === 2) {
      return this.projectPointToLineSegment(point, points[0], points[1])
    }

    // Quadratic (3 points) or cubic (4 points) Bézier. bezier-js project()
    // does a coarse LUT scan plus local refinement, which is far more precise
    // than fixed-step sampling at high magnification.
    const projected = new Bezier(...points).project(point)
    return {
      point: { x: projected.x, y: projected.y },
      distance: distance(point, projected),
    }
  }

  private projectPointToLineSegment(
    point: { x: number; y: number },
    p1: { x: number; y: number },
    p2: { x: number; y: number }
  ) {
    const dx = p2.x - p1.x
    const dy = p2.y - p1.y
    if (dx === 0 && dy === 0) {
      return { point: p1, distance: distance(point, p1) }
    }

    const t = Math.max(
      0,
      Math.min(
        1,
        ((point.x - p1.x) * dx + (point.y - p1.y) * dy) / (dx * dx + dy * dy)
      )
    )
    const projected = { x: p1.x + t * dx, y: p1.y + t * dy }
    return { point: projected, distance: distance(point, projected) }
  }

  private segmentKey(contourIndex: number, pointIndices: number[]): string {
    return `${contourIndex}:${pointIndices.join('-')}`
  }

  private getPointByIndex(
    path: { iterPoints(): Generator<IndexedPoint, void> },
    index: number
  ): IndexedPoint | null {
    for (const pt of path.iterPoints()) {
      if (pt.index === index) {
        return pt
      }
    }
    return null
  }
}

function distance(a: { x: number; y: number }, b: { x: number; y: number }) {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

const coalescedEventsOf = (event: PointerEvent) => {
  const coalesced = event.getCoalescedEvents?.() ?? []
  return coalesced.length > 0 ? coalesced : [event]
}

class EventStreamImpl {
  private events: ToolEvent[] = []
  private resolvers: ((event: ToolEvent | undefined) => void)[] = []
  done_ = false
  isCancelled = false
  isForMenu = false

  push(event: ToolEvent) {
    if (this.resolvers.length > 0) {
      const resolve = this.resolvers.shift()!
      resolve(event)
    } else {
      this.events.push(event)
    }
  }

  end() {
    this.done_ = true
    while (this.resolvers.length > 0) {
      const resolve = this.resolvers.shift()!
      resolve(undefined)
    }
  }

  async next(): Promise<ToolEvent | undefined> {
    if (this.events.length > 0) {
      return this.events.shift()
    }
    if (this.done_) {
      return undefined
    }
    return new Promise((resolve) => {
      this.resolvers.push(resolve)
    })
  }

  done() {
    this.end()
  }
}
