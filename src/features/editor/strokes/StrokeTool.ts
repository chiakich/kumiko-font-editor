import type { StrokeNode } from '@/domain'
import {
  addDrawnPoint,
  buildLongerStroke,
  buildNewStroke,
  getDrawing,
  getPaths,
} from '@/features/editor/strokes/drawing'
import { packPaths } from '@/font/packPaths'
import { alignPoint, lockToAxis } from '@/features/editor/strokes/strokeSnap'
import {
  finishDrawing,
  useStrokeState,
} from '@/features/editor/strokes/strokeState'
import {
  BaseTool,
  type EventStream,
  type ToolEvent,
} from '@/features/editor/tools/BaseTool'
import { asyncEventIterator } from '@/features/editor/tools/toolPrimitives'
import { distance, type Point } from '@/lib/curves/bezier'
import { setHasDrawnStroke } from '@/lib/preferences/strokeHint'
import { pickOutlineKind } from '@/lib/strokes/reshapeStroke'
import { getAlignableStrokes } from '@/lib/strokes/shownStrokes'
import type { Stroke } from '@/lib/strokes/stroke'
import { outlineStroke } from '@/lib/strokes/strokeOutline'
import { straightenPoint, traceStroke } from '@/lib/strokes/traceStroke'
import { useStore } from '@/store'

const DRAG_PIXELS = 5
const SHAKE_PIXELS = 3
const SNAP_PIXELS = 7

// A drag draws a stroke in one go, clicks set its points one by one.
export class StrokeTool extends BaseTool {
  override identifier = 'stroke'
  private stopFollowing: (() => void) | null = null
  private frame: number | null = null

  override activate() {
    this.setCursor('crosshair')
    this.showPreview(null)
    this.stopFollowing = useStrokeState.subscribe(({ drawing }, before) => {
      if (drawing !== before.drawing) this.showPreview(null)
    })
  }

  override deactivate() {
    this.stopFollowing?.()
    this.stopFollowing = null
    this.showPreview(null)
    this.sceneModel.shapePreviewPath = undefined
    super.deactivate()
  }

  override handleHover(event: ToolEvent) {
    this.setCursor('crosshair')
    if (this.getOwnDrawing()) {
      this.previewNextPoint(this.placePoint(event), event)
    }
  }

  async handleDrag(eventStream: EventStream, initialEvent: ToolEvent) {
    initialEvent.preventDefault()
    const glyphId = this.sceneModel.glyph?.glyphId
    const glyph = this.sceneModel.glyph
    if (!glyphId || !this.sceneModel.canEdit) {
      eventStream.done()
      return
    }
    const paths = getPaths(glyphId)
    const isGoingOn = this.getOwnDrawing() !== null
    const drawn = [this.localPoint(initialEvent)]
    let isDrag = false
    let lastEvent = initialEvent
    if (isGoingOn) {
      this.previewNextPoint(this.placePoint(initialEvent), initialEvent)
    }
    for await (const event of asyncEventIterator(eventStream)) {
      lastEvent = event
      const point = this.localPoint(event)
      drawn.push(point)
      isDrag ||= distance(drawn[0]!, point) > this.toUnits(DRAG_PIXELS)
      if (isGoingOn) {
        this.previewNextPoint(this.placePoint(event), event)
      } else if (isDrag) {
        this.schedulePreview(() => {
          const line = this.traceLine(drawn, event)
          return line && buildNewStroke(glyphId, line)
        })
      }
    }
    this.showPreview(null)
    // Another character or master can be shown by now.
    if (
      eventStream.isCancelled ||
      this.sceneModel.glyph?.glyphId !== glyph?.glyphId ||
      getPaths(glyphId) !== paths ||
      !this.sceneModel.canEdit
    ) {
      return
    }
    if (isDrag && !isGoingOn) {
      const line = this.traceLine(drawn, lastEvent)
      if (line) {
        useStore.getState().addStroke(glyphId, buildNewStroke(glyphId, line))
        setHasDrawnStroke(true)
      }
      return
    }
    this.setPoint(glyphId, this.placePoint(lastEvent))
    if (lastEvent.pointerType === 'touch' || !this.getOwnDrawing()) return
    this.previewNextPoint(this.placePoint(lastEvent), lastEvent)
  }

  private toUnits(pixels: number) {
    return pixels / this.canvasController.magnification
  }

  private getOwnDrawing() {
    const drawing = getDrawing()
    if (drawing?.glyphId === this.sceneModel.glyph?.glyphId) return drawing
    finishDrawing()
    return null
  }

  private getLastPoint(): Point | null {
    const drawing = this.getOwnDrawing()
    return drawing && (drawing.stroke?.line.at(-1) ?? drawing.start)
  }

  private setPoint(glyphId: string, point: Point) {
    const last = this.getLastPoint()
    // A click on the last point says that there are no more.
    if (
      last &&
      distance(last, point) <=
        this.toUnits(this.sceneController.mouseClickMargin)
    ) {
      finishDrawing()
      return
    }
    addDrawnPoint(glyphId, point)
  }

  private placePoint(event: ToolEvent): Point {
    const point = this.localPoint(event)
    const last = this.getLastPoint()
    this.sceneModel.alignmentGuides = []
    if (last && event.shiftKey) return lockToAxis(point, last)
    if (event.ctrlKey) return point
    const others = getAlignableStrokes(this.sceneModel).flatMap(({ stroke }) =>
      stroke.line.filter(({ kind }) => kind === 'oncurve')
    )
    const aligned = alignPoint(point, others, this.toUnits(SNAP_PIXELS))
    this.sceneModel.alignmentGuides = aligned.guides
    return last ? straightenPoint(aligned.point, last) : aligned.point
  }

  private traceLine(drawn: Point[], { shiftKey }: ToolEvent) {
    const [start, end] = [drawn[0]!, drawn.at(-1)!]
    return shiftKey
      ? ([start, lockToAxis(end, start)].map(({ x, y }) => ({
          kind: 'oncurve',
          x: Math.round(x),
          y: Math.round(y),
        })) as StrokeNode[])
      : traceStroke(drawn, this.toUnits(SHAKE_PIXELS))
  }

  private previewNextPoint(point: Point, { pointerType }: ToolEvent) {
    const last = this.getLastPoint()
    if (last && distance(last, point) > this.toUnits(DRAG_PIXELS)) {
      this.schedulePreview(() => buildLongerStroke(point))
    } else if (last && pointerType !== 'touch') {
      this.schedulePreview(() => null)
    }
  }

  // Many moves can come between two frames.
  private schedulePreview(build: () => Stroke | null) {
    if (this.frame !== null) cancelAnimationFrame(this.frame)
    this.frame = requestAnimationFrame(() => this.showPreview(build()))
  }

  private showPreview(stroke: Stroke | null) {
    if (this.frame !== null) cancelAnimationFrame(this.frame)
    this.frame = null
    const glyphId = this.sceneModel.glyph?.glyphId
    const nodes =
      stroke &&
      glyphId &&
      outlineStroke(stroke, {
        kind: pickOutlineKind(getPaths(glyphId), useStore.getState().fontData),
      })
    this.sceneModel.shapePreviewPath = nodes
      ? new Path2D(
          packPaths([{ id: 'preview', closed: true, nodes }]).toSVGPath()
        )
      : this.markStart()
    if (!stroke) this.sceneModel.alignmentGuides = []
    this.canvasController.requestUpdate()
  }

  private markStart() {
    const drawing = getDrawing()
    if (!drawing || drawing.stroke) return undefined
    const mark = new Path2D()
    mark.arc(
      drawing.start.x,
      drawing.start.y,
      this.toUnits(DRAG_PIXELS),
      0,
      Math.PI * 2
    )
    return mark
  }
}
