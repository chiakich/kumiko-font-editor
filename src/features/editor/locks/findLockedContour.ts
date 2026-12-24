import type { SceneController } from '@/features/editor/tools'
import { isContourLocked } from '@/lib/glyph/lockedContours'

// The locked contour under a place on the page, which no tool can hit.
export const findLockedContour = (
  controller: SceneController,
  place: { pageX: number; pageY: number }
): string | null => {
  const { sceneModel, canvasController, mouseClickMargin } = controller
  const glyph = sceneModel.glyph
  const path = glyph?.glyph.path
  if (!glyph || !path?.contourToPath2D || !path.contourInfo) return null
  const { context, magnification } = canvasController
  const point = controller.localPoint(place)
  const [x, y] = [point.x - glyph.x, point.y - glyph.y]
  context.save()
  context.lineWidth = (2 * mouseClickMargin) / magnification
  try {
    for (let index = path.numContours - 1; index >= 0; index -= 1) {
      if (!isContourLocked(sceneModel, index)) continue
      const outline = path.contourToPath2D(index)
      if (
        context.isPointInPath(outline, x, y) ||
        context.isPointInStroke(outline, x, y)
      ) {
        return glyph.pointRefs![path.contourInfo[index]!.endPoint]!.pathId
      }
    }
    return null
  } finally {
    context.restore()
  }
}
