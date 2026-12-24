import { StrokePreview } from '@/features/editor/strokes/strokePreview'
import type { SceneControllerInterface } from '@/features/editor/tools/BaseTool'
import type { WholeSelection } from '@/features/editor/wholeShapes/wholeSelection'
import type { Point } from '@/lib/curves/bezier'
import { pointSelectionKey } from '@/lib/glyph/glyphSelection'
import type { CanvasController } from '@/sceneView/CanvasController'
import type { SceneModel } from '@/sceneView/SceneView'
import { useStore } from '@/store'

// The originals stay on the canvas while copies of them are dragged.
export class DragCopy {
  // Of the copies, which come after all other points.
  readonly pointIndices: number[]
  private readonly pathIds: string[]
  private readonly preview: StrokePreview

  private constructor(preview: StrokePreview, { paths }: WholeSelection) {
    const pointCount = preview.paths.reduce(
      (sum, { nodes }) => sum + nodes.length,
      0
    )
    const copies = paths.map((path) => ({ ...path, id: `copy-${path.id}` }))
    this.preview = preview
    this.pathIds = paths.map(({ id }) => id)
    this.pointIndices = paths
      .flatMap(({ nodes }) => nodes)
      .map((_, index) => pointCount + index)
    preview.show([...preview.paths, ...copies])
  }

  static start(
    model: SceneModel,
    controller: SceneControllerInterface,
    canvas: CanvasController,
    whole: WholeSelection
  ) {
    const preview = StrokePreview.start(model, controller, canvas)
    if (!preview) return null
    const copy = new DragCopy(preview, whole)
    controller.previewSelection(
      new Set(copy.pointIndices.map(pointSelectionKey))
    )
    return copy
  }

  // Back to moving the originals.
  cancel() {
    this.preview.end({ isKept: false })
  }

  finish(by: Point) {
    const isMoved = Math.round(by.x) !== 0 || Math.round(by.y) !== 0
    const count =
      isMoved && this.preview.isCurrent
        ? useStore
            .getState()
            .duplicatePaths(this.preview.glyphId, this.pathIds, by)
        : 0
    this.preview.end({ isKept: count > 0 })
  }
}
