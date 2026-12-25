import {
  holdBrushNib,
  releaseBrushNib,
  setBrushWeight,
  useBrushNib,
} from '@/features/editor/strokes/brushNib'
import {
  BRUSH_SIZES,
  findSizeStep,
  readBrushSize,
  resizeBrush,
} from '@/features/editor/strokes/brushSize'
import {
  getBrushWeight,
  getIsBrushFlat,
  getUsualBrushWeight,
} from '@/features/editor/strokes/drawing'
import { useStrokeState } from '@/features/editor/strokes/strokeState'
import {
  BaseTool,
  type EventStream,
  type ToolEvent,
} from '@/features/editor/tools/BaseTool'
import { notePressure, usePenInput } from '@/features/editor/tools/penInput'
import { asyncEventIterator } from '@/features/editor/tools/toolPrimitives'
import { getIsBrushEven } from '@/lib/preferences/brushPreference'
import { drawInkPath } from '@/lib/writing/drawInkPath'
import { finishHandwriting, readHandwriting } from '@/lib/writing/handwriting'
import { outlineInk } from '@/lib/writing/inkOutline'
import { hasPressure, readSample, type PenSample } from '@/lib/writing/samples'
import { listShares } from '@/lib/writing/shares'
import type { StrokeWeight } from '@/lib/strokes/strokeDefaults'
import type { BrushNib, SceneModel } from '@/sceneView/types'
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

// Too few to tell whether a pen has no pressure or was only put down.
const FEW_SAMPLES = 8

// How far a hand moves from one size to the next.
const SIZE_PIXELS = 10

// Of the em, where CJK characters have their middle.
const MIDDLE_HEIGHT = 0.38

const LIGHT_TOUCH = 0.05
const FULL_TOUCH = 1

const sizeNib = ({ x, y }: StrokeWeight, pressure?: number) => {
  const [share] =
    pressure === undefined
      ? [1]
      : listShares([{ x: 0, y: 0, time: 0, pressure }], 'pen', Math.max(x, y))
  return { width: x * share!, height: y * share! }
}

// Draws strokes that get wider and thinner with the pressure of the hand.
export class BrushTool extends BaseTool {
  override identifier = 'brush'
  private frame: number | null = null
  private rest: ReturnType<typeof setTimeout> | null = null
  private isDrawing = false

  override activate() {
    this.setCursor('crosshair')
    this.sceneModel.brushNib = () => this.readNib()
  }

  override deactivate() {
    super.deactivate()
    this.sceneModel.brushNib = undefined
    this.showPreview(undefined)
  }

  override handleHover({ altKey }: ToolEvent) {
    this.setCursor(altKey ? 'ew-resize' : 'crosshair')
    this.canvasController.requestUpdate()
  }

  async handleDrag(eventStream: EventStream, initialEvent: ToolEvent) {
    initialEvent.preventDefault()
    const glyph = this.sceneModel.glyph
    const glyphId = glyph?.glyphId
    if (!glyphId || !this.sceneModel.canEdit) {
      eventStream.done()
      return
    }
    if (initialEvent.altKey) {
      await this.resize(eventStream, initialEvent, glyphId)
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
    this.isDrawing = true
    const add = (event: ToolEvent) => {
      samples.push(readSample(this.localPoint(event), event, samples.at(-1)))
      this.frame ??= requestAnimationFrame(() => {
        preview(samples)
        // Some browsers call a pen a mouse until it draws.
        if (!usePenInput.getState().hasPressure && hasPressure(samples)) {
          notePressure(true)
        }
        // A stroke ends otherwise when the hand has stopped first.
        this.rest = setTimeout(
          () => preview([...samples, restAfter(samples)]),
          REST_MS
        )
      })
    }
    add(initialEvent)
    for await (const event of asyncEventIterator(eventStream)) add(event)
    this.isDrawing = false
    this.showPreview(undefined)
    // Another character or master can be shown by now.
    if (
      eventStream.isCancelled ||
      this.sceneModel.glyph?.glyphId !== glyphId ||
      !this.sceneModel.canEdit
    ) {
      return
    }
    const { ink, hasPressure: isPressed } = finishHandwriting(samples, options)
    const isPen = initialEvent.pointerType === 'pen'
    if (isPressed || !isPen || samples.length >= FEW_SAMPLES) {
      notePressure(isPressed, isPen)
    }
    useStrokeState.setState({
      brushed: { glyphId, usual: getUsualBrushWeight(glyphId) },
    })
    useStore.getState().addInk(glyphId, (settings) => outlineInk(ink, settings))
    this.canvasController.requestUpdate()
  }

  // To the right or up it gets thicker, and the nib stays where it was pressed.
  private async resize(
    eventStream: EventStream,
    { pageX, pageY, ...event }: ToolEvent,
    glyphId: string
  ) {
    const weight = getBrushWeight(glyphId)
    const usual = getUsualBrushWeight(glyphId)
    const from = findSizeStep(readBrushSize(weight, usual))
    let before = 0
    holdBrushNib(this.localPoint({ ...event, pageX, pageY }))
    this.canvasController.requestUpdate()
    for await (const event of asyncEventIterator(eventStream)) {
      const moved = event.pageX - pageX - (event.pageY - pageY)
      const steps = Math.trunc(moved / SIZE_PIXELS)
      if (steps === before) continue
      before = steps
      const size =
        BRUSH_SIZES[
          Math.min(BRUSH_SIZES.length - 1, Math.max(0, from + steps))
        ]!
      setBrushWeight(
        glyphId,
        steps === 0 ? weight : resizeBrush(weight, usual, size)
      )
      this.canvasController.requestUpdate()
    }
    releaseBrushNib()
    this.canvasController.requestUpdate()
  }

  private readNib(): BrushNib | null {
    const { glyph, canEdit, pointer, unitsPerEm = 1000 } = this.sceneModel
    if (!glyph?.glyphId || !canEdit || this.isDrawing) return null
    const { isSizing, at } = useBrushNib.getState()
    let place = at === 'middle' ? null : at
    if (!at && pointer) {
      const { x, y } = this.canvasController.localPoint(pointer)
      place = { x: x - glyph.x, y: y - glyph.y }
    }
    if (!place && isSizing) place = this.findMiddle(glyph, unitsPerEm)
    if (!place) return null
    const weight = getBrushWeight(glyph.glyphId)
    const isPressed = usePenInput.getState().hasPressure && !getIsBrushEven()
    return {
      ...place,
      full: sizeNib(weight, isPressed ? FULL_TOUCH : undefined),
      light: isPressed ? sizeNib(weight, LIGHT_TOUCH) : null,
      text: isSizing
        ? `${Math.round(readBrushSize(weight, getUsualBrushWeight(glyph.glyphId)))}%`
        : null,
    }
  }

  // Of the character, among whose strokes it is compared, or else of what is
  // seen of it.
  private findMiddle(
    { x, y, glyph }: NonNullable<SceneModel['glyph']>,
    unitsPerEm: number
  ) {
    const { canvasWidth, canvasHeight } = this.canvasController
    const middle = { x: glyph.xAdvance / 2, y: unitsPerEm * MIDDLE_HEIGHT }
    const shown = this.canvasController.canvasPoint({
      x: middle.x + x,
      y: middle.y + y,
    })
    const isInside = (value: number, size: number) =>
      value > size * 0.15 && value < size * 0.85
    if (isInside(shown.x, canvasWidth) && isInside(shown.y, canvasHeight)) {
      return middle
    }
    const { xMin, xMax, yMin, yMax } = this.canvasController.getViewBox()
    return { x: (xMin + xMax) / 2 - x, y: (yMin + yMax) / 2 - y }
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
