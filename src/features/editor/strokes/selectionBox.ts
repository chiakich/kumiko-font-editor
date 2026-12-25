import { isStrokeEndSelection } from '@/features/editor/tools/PointerTool/dragShaping'
import { buildSelectionTransformBounds } from '@/features/editor/tools/PointerTool/transform'
import {
  getEditableStrokes,
  getOnlySelectedStroke,
  isStraightLine,
} from '@/lib/strokes/shownStrokes'
import { pointSelectionKey } from '@/lib/glyph/glyphSelection'
import type { SceneModel } from '@/sceneView/SceneView'

// The handles of the box would lie on the points that are to be dragged.
export const buildSelectionBox = (model: SceneModel, indices: number[]) => {
  const path = model.glyph?.glyph.path
  const stroke = getOnlySelectedStroke(
    getEditableStrokes(model),
    new Set(indices.map(pointSelectionKey))
  )
  return path &&
    !(stroke && isStraightLine(stroke.stroke)) &&
    !isStrokeEndSelection(model.glyph, indices)
    ? buildSelectionTransformBounds(path, indices)
    : undefined
}
