import {
  getMoveIntoView,
  toCanvasPoint,
  type Point,
} from '@/features/editor/comments/commentPlaces'
import { getInsets } from '@/features/editor/windows/freeArea'
import type { CanvasController } from '@/sceneView'

// Asks the canvas itself, which may have been fitted since the last render.
export const showPlace = (
  controller: CanvasController | undefined,
  place: Point,
  origin: Point
) => {
  if (!controller) return
  const size = {
    width: controller.canvasWidth,
    height: controller.canvasHeight,
  }
  const { viewport } = controller
  const point = toCanvasPoint(place, { size, viewport, origin })
  const { x, y } = getMoveIntoView(point, size, getInsets(size))
  if (x !== 0 || y !== 0) controller.panBy(x, y)
}
