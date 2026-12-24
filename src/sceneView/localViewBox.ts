import type { CanvasController } from '@/sceneView/CanvasController'
import type { PositionedGlyph } from '@/sceneView/types'

// What the canvas shows, in the coordinates of a glyph of the line.
export const getLocalViewBox = (
  controller: CanvasController,
  { x, y }: PositionedGlyph
) => {
  const box = controller.getViewBox()
  return {
    xMin: box.xMin - x,
    xMax: box.xMax - x,
    yMin: box.yMin - y,
    yMax: box.yMax - y,
  }
}
