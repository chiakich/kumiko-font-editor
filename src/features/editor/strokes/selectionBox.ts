import { buildSelectionTransformBounds } from '@/features/editor/tools/PointerTool/transform'
import {
  getEditableStrokes,
  getOnlySelectedStroke,
  isStraightLine,
} from '@/lib/strokes/shownStrokes'
import { pointSelectionKey } from '@/lib/glyph/glyphSelection'
import type { SceneModel } from '@/sceneView/SceneView'

// The handles of the box would lie on the ends of a straight stroke.
export const buildSelectionBox = (model: SceneModel, indices: number[]) => {
  const path = model.glyph?.glyph.path
  const stroke = getOnlySelectedStroke(
    getEditableStrokes(model),
    new Set(indices.map(pointSelectionKey))
  )
  return path && !(stroke && isStraightLine(stroke.stroke))
    ? buildSelectionTransformBounds(path, indices)
    : undefined
}
