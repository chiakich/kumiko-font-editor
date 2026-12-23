import {
  BaseTool,
  type EventStream,
  type ToolEvent,
} from '@/features/editor/tools/BaseTool'
import {
  asyncEventIterator,
  constrainHorizontalVerticalDiagonal,
} from '@/features/editor/tools/toolPrimitives'
import {
  getCorners,
  scaleFromCorner,
  type TracingBox,
} from '@/lib/tracingImage/placement'

// Active only while the user adjusts the picture, and it touches nothing else.
export class TracingImageTool extends BaseTool {
  identifier = 'tracing'

  override activate(): void {
    this.setCursor('move')
  }

  override handleHover(event: ToolEvent): void {
    const corner = this.findCorner(event)
    this.setCursor(
      corner === null
        ? 'move'
        : corner === 'nw' || corner === 'se'
          ? 'nwse-resize'
          : 'nesw-resize'
    )
  }

  async handleDrag(
    eventStream: EventStream,
    initialEvent: ToolEvent
  ): Promise<void> {
    const box = this.sceneModel.tracingImage?.box
    if (!box) return
    const start = this.localPoint(initialEvent)
    const corner = this.findCorner(initialEvent)
    const grip = getCorners(box).find(({ id }) => id === corner)

    let isDragging = false
    for await (const event of asyncEventIterator(eventStream)) {
      isDragging ||= BaseTool.shouldInitiateDrag(
        { x: initialEvent.pageX, y: initialEvent.pageY },
        { x: event.pageX, y: event.pageY }
      )
      if (!isDragging) continue
      const raw = this.localPoint(event)
      if (grip) {
        this.move(
          scaleFromCorner(box, grip.id, {
            x: grip.x + raw.x - start.x,
            y: grip.y + raw.y - start.y,
          })
        )
      } else {
        const point = event.shiftKey
          ? constrainHorizontalVerticalDiagonal(start, raw)
          : raw
        this.move({
          ...box,
          x: box.x + point.x - start.x,
          y: box.y + point.y - start.y,
        })
      }
    }
  }

  private move(box: TracingBox) {
    this.sceneController.onMoveTracingImage?.(box)
  }

  private findCorner(event: ToolEvent) {
    const box = this.sceneModel.tracingImage?.box
    if (!box) return null
    const point = this.localPoint(event)
    const reach =
      this.sceneController.mouseClickMargin /
      this.canvasController.magnification
    const [nearest] = getCorners(box)
      .map(({ id, x, y }) => ({
        id,
        distance: Math.hypot(x - point.x, y - point.y),
      }))
      .sort((a, b) => a.distance - b.distance)
    return nearest.distance <= reach ? nearest.id : null
  }
}
