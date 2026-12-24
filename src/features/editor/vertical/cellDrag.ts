import type { EventStream, ToolEvent } from '@/features/editor/tools/BaseTool'
import { asyncEventIterator } from '@/features/editor/tools/PointerTool/events'
import { getShownBearings } from '@/sceneView/cellBearings'
import type { CanvasController } from '@/sceneView/CanvasController'
import type { CellSide } from '@/sceneView/cellGrips'
import type { SceneModel } from '@/sceneView/types'
import { useStore } from '@/store'

const THRESHOLD = 3
const SNAP = 6

// Moves the room of the glyph up or down while the outline stays where it is.
export const dragCell = async ({
  side,
  start,
  eventStream,
  localPoint,
  model,
  canvas,
}: {
  side: CellSide
  start: { y: number }
  eventStream: EventStream
  localPoint: (event: ToolEvent) => { y: number }
  model: SceneModel
  canvas: CanvasController
}) => {
  const { glyph } = model
  const cell = glyph?.vertical
  const bearings = getShownBearings(glyph)
  if (!glyph?.glyphId || !cell || !bearings) return
  const neighbours = (model.glyphs ?? [])
    .filter((other) => other !== glyph)
    .map((other) => ({ other, y: other.y }))
  const { getState } = useStore
  const { glyphId } = glyph
  const centred = Math.floor((bearings.bottom - bearings.top) / 2)
  let move: number | null = null

  const show = (delta: number) => {
    glyph.vertical = { ...cell, top: cell.top + delta }
    for (const { other, y } of neighbours) other.y = y + delta
  }

  model.activeCellSide = side
  canvas.requestUpdate()
  for await (const event of asyncEventIterator(eventStream)) {
    if (model.glyph !== glyph) continue
    // Counted on the screen, so that a close look allows small moves.
    const unit = 1 / canvas.magnification
    const distance = localPoint(event).y - start.y
    if (move === null && Math.abs(distance) < THRESHOLD * unit) continue
    const isNearCentre =
      !event.ctrlKey && Math.abs(distance - centred) <= SNAP * unit
    move = isNearCentre ? centred : Math.round(distance)
    show(move)
    if (glyph.glyph.metrics) {
      getState().setPreviewGlyphMetrics(glyphId, {
        ...glyph.glyph.metrics,
        vertical: { top: bearings.top + move, bottom: bearings.bottom - move },
      })
    }
    canvas.requestUpdate()
  }

  model.activeCellSide = null
  getState().clearPreviewGlyphMetrics(glyphId)
  // The glyph may have been changed or switched under the pointer.
  if (model.glyph === glyph && move) {
    getState().updateGlyphVerticalMetrics(glyphId, { origin: cell.top + move })
  } else {
    show(0)
  }
  canvas.requestUpdate()
}
