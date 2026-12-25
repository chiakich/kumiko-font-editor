import {
  getBrushWeight,
  getIsBrushFlat,
} from '@/features/editor/strokes/drawing'
import { useStrokeState } from '@/features/editor/strokes/strokeState'
import {
  BaseTool,
  type EventStream,
  type ToolEvent,
} from '@/features/editor/tools/BaseTool'
import { notePressure } from '@/features/editor/tools/penInput'
import { asyncEventIterator } from '@/features/editor/tools/toolPrimitives'
import { getIsBrushEven } from '@/lib/preferences/brushPreference'
import { drawInkPath } from '@/lib/writing/drawInkPath'
import { finishHandwriting, readHandwriting } from '@/lib/writing/handwriting'
import { outlineInk } from '@/lib/writing/inkOutline'
import { readSample, type PenSample } from '@/lib/writing/samples'
import { useStore } from '@/store'

// How far a hand shakes on the screen. Zoomed out, that would be too much of
// the character.
const SHAKE_PIXELS = 2.5
const MAX_SHAKE = 6

// Without news for this long the hand rests.
const REST_MS = 70

const restAfter = (samples: PenSample[]): PenSample => {
  const last = samples.at(-1)!
  return { ...last, time: last.time + REST_MS }
}

// Draws strokes that get wider and thinner with the pressure of the hand.
export class BrushTool extends BaseTool {
  override identifier = 'brush'
  private frame: number | null = null
  private rest: ReturnType<typeof setTimeout> | null = null

  override activate() {
    this.setCursor('crosshair')
  }

  override deactivate() {
    super.deactivate()
    this.showPreview(undefined)
  }

  override handleHover() {
    this.setCursor('crosshair')
  }

  async handleDrag(eventStream: EventStream, initialEvent: ToolEvent) {
    initialEvent.preventDefault()
    const glyph = this.sceneModel.glyph
    const glyphId = glyph?.glyphId
    if (!glyphId || !this.sceneModel.canEdit) {
      eventStream.done()
      return
    }
    const options = {
      weight: getBrushWeight(glyphId),
      shake: Math.min(
        MAX_SHAKE,
        SHAKE_PIXELS / this.canvasController.magnification
      ),
      isEven: getIsBrushEven(),
      isFlat: getIsBrushFlat(),
    }
    const samples: PenSample[] = []
    const preview = (drawn: PenSample[]) =>
      this.showPreview(drawInkPath(readHandwriting(drawn, options)))
    const add = (event: ToolEvent) => {
      samples.push(readSample(this.localPoint(event), event, samples.at(-1)))
      this.frame ??= requestAnimationFrame(() => {
        preview(samples)
        // A stroke ends otherwise when the hand has stopped first.
        this.rest = setTimeout(
          () => preview([...samples, restAfter(samples)]),
          REST_MS
        )
      })
    }
    add(initialEvent)
    for await (const event of asyncEventIterator(eventStream)) add(event)
    this.showPreview(undefined)
    // Another character or master can be shown by now.
    if (
      eventStream.isCancelled ||
      this.sceneModel.glyph?.glyphId !== glyphId ||
      !this.sceneModel.canEdit
    ) {
      return
    }
    const { ink, hasPressure } = finishHandwriting(samples, options)
    notePressure(hasPressure)
    useStrokeState.setState({ brushed: { glyphId, weight: options.weight } })
    useStore.getState().addInk(glyphId, (settings) => outlineInk(ink, settings))
    this.canvasController.requestUpdate()
  }

  private showPreview(path: Path2D | undefined) {
    if (this.frame !== null) cancelAnimationFrame(this.frame)
    if (this.rest !== null) clearTimeout(this.rest)
    this.frame = null
    this.rest = null
    this.sceneModel.brushPreviewPath = path
    this.canvasController.requestUpdate()
  }
}
