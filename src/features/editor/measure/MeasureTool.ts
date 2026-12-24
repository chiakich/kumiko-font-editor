import {
  BaseTool,
  type EventStream,
  type ToolEvent,
} from '@/features/editor/tools/BaseTool'
import {
  asyncEventIterator,
  constrainHorizontalVerticalDiagonal,
} from '@/features/editor/tools/toolPrimitives'

// On the screen, so it is the same at every size.
const DRAG_DISTANCE = 3

// Only says where to measure; `readMeasurement` does it.
export class MeasureTool extends BaseTool {
  identifier = 'ruler'

  override activate(): void {
    this.setCursor('crosshair')
    this.sceneModel.ruler = { touched: null, line: null }
  }

  override deactivate(): void {
    super.deactivate()
    this.sceneModel.ruler = undefined
  }

  override handleHover(): void {
    this.set({ touched: null })
  }

  async handleDrag(
    eventStream: EventStream,
    initialEvent: ToolEvent
  ): Promise<void> {
    initialEvent.preventDefault()
    if (initialEvent.pointerType === 'touch') {
      this.touch(initialEvent)
      for await (const event of asyncEventIterator(eventStream)) {
        this.touch(event)
      }
      return
    }

    this.set({ line: null })
    // Not every pen is noticed before it touches the screen.
    if (initialEvent.pointerType === 'pen') this.touch(initialEvent)
    const start = this.localPoint(initialEvent)
    for await (const event of asyncEventIterator(eventStream)) {
      const moved = Math.hypot(
        event.pageX - initialEvent.pageX,
        event.pageY - initialEvent.pageY
      )
      if (moved <= DRAG_DISTANCE && !this.sceneModel.ruler?.line) continue
      const here = this.localPoint(event)
      const end = event.shiftKey
        ? constrainHorizontalVerticalDiagonal(start, here)
        : here
      const length = Math.hypot(end.x - start.x, end.y - start.y)
      if (length === 0) continue
      this.set({
        touched: null,
        line: {
          ...start,
          way: {
            x: (end.x - start.x) / length,
            y: (end.y - start.y) / length,
          },
        },
      })
    }
  }

  private touch(event: ToolEvent) {
    this.set({
      touched: {
        ...this.localPoint(event),
        glyphId: this.sceneModel.glyph?.glyphId,
      },
    })
  }

  private set(change: Partial<NonNullable<typeof this.sceneModel.ruler>>) {
    // A drag can outlast the tool.
    if (!this.sceneModel.ruler) return
    this.sceneModel.ruler = { ...this.sceneModel.ruler, ...change }
    this.canvasController.requestUpdate()
  }
}
