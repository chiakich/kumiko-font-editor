import type { Point } from '@/features/editor/comments/commentPlaces'
import type { SceneController } from '@/features/editor/tools'
import { getTransformHandleAtPoint } from '@/features/editor/tools/PointerTool/transform'
import {
  findStrokeOfPoint,
  findStrokeTarget,
  getEditableStrokes,
  getOnlySelectedStroke,
} from '@/lib/strokes/shownStrokes'
import { isOnTurnKnob } from '@/sceneView/turnKnob'

// How near a point keeps a press from opening the pin over it.
const POINT_MARGIN = 10

const isOnPoint = (controller: SceneController, point: Point) => {
  const strokes = getEditableStrokes(controller.sceneModel)
  const selected = getOnlySelectedStroke(strokes, controller.selection)
  const { magnification } = controller.canvasController
  const reach = POINT_MARGIN / magnification
  const target =
    selected && findStrokeTarget(selected.stroke, point, reach, magnification)
  if (target?.kind === 'point') return true
  const hit = controller.hitTestAtPoint(point, POINT_MARGIN)
  return (
    (hit.type === 'point' || hit.type === 'handle') &&
    // All of a stroke answers as if it were a point.
    !findStrokeOfPoint(strokes, hit.pointIndex)
  )
}

// What the pointer can drag comes before anything that lies over it.
export const isOnEditPoint = (
  controller: SceneController,
  point: Point,
  isTouch = false
) =>
  isOnPoint(controller, point) ||
  isOnTurnKnob(
    controller.sceneModel,
    controller.canvasController,
    point,
    isTouch
  ) ||
  Boolean(
    getTransformHandleAtPoint(
      point,
      controller.sceneModel.selectionTransformBounds,
      controller.canvasController.magnification
    )
  )
