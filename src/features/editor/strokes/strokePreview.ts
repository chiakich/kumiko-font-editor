import { activeLayer, type PathData } from '@/domain'
import { withPreviewPaths } from '@/features/editor/canvas/workspace/layout/positionedGlyphs'
import type { SceneControllerInterface } from '@/features/editor/tools/BaseTool'
import { getPreviewGlyphMetrics } from '@/features/editor/tools/PointerTool/pathEditing'
import { getEditableStrokes, listStrokeKeys } from '@/lib/strokes/shownStrokes'
import { getShownBearings } from '@/sceneView/cellBearings'
import type { CanvasController } from '@/sceneView/CanvasController'
import type { PositionedGlyph, SceneModel } from '@/sceneView/SceneView'
import { useStore } from '@/store'

// Shows other outlines on the canvas until they are saved or taken back.
export class StrokePreview {
  readonly glyphId: string
  readonly paths: PathData[]
  private shown: PositionedGlyph
  private readonly original: PositionedGlyph
  private readonly selection: Set<string>
  private readonly model: SceneModel
  private readonly controller: SceneControllerInterface
  private readonly canvas: CanvasController

  private constructor(
    original: PositionedGlyph,
    paths: PathData[],
    model: SceneModel,
    controller: SceneControllerInterface,
    canvas: CanvasController
  ) {
    this.glyphId = original.glyphId!
    this.original = original
    this.shown = original
    this.paths = paths
    this.model = model
    this.controller = controller
    this.selection = controller.selection
    this.canvas = canvas
  }

  static start(
    model: SceneModel,
    controller: SceneControllerInterface,
    canvas: CanvasController
  ) {
    const paths = readPaths(model.glyph?.glyphId)
    return model.glyph && paths
      ? new StrokePreview(model.glyph, paths, model, controller, canvas)
      : null
  }

  // False once the glyph was changed or left under the pointer.
  get isCurrent() {
    return (
      this.model.glyph === this.shown && readPaths(this.glyphId) === this.paths
    )
  }

  show(paths: PathData[]) {
    if (!this.isCurrent) return
    this.replace(withPreviewPaths(this.original, paths))
    const metrics = getPreviewGlyphMetrics(
      this.shown.glyph.path,
      this.original.glyph.xAdvance
    )
    if (metrics) {
      this.controller.onPreviewGlyphMetrics?.(this.glyphId, {
        ...metrics,
        vertical: getShownBearings(this.shown) ?? undefined,
      })
    }
  }

  // The outline can have got more or fewer points.
  select(pathIds: string[]) {
    this.controller.previewSelection(
      new Set(
        getEditableStrokes(this.model)
          .filter(({ pathId }) => pathIds.includes(pathId))
          .flatMap(listStrokeKeys)
      )
    )
  }

  end({ isKept }: { isKept: boolean }) {
    this.controller.onClearPreviewGlyphMetrics?.(this.glyphId)
    if (!isKept && this.model.glyph === this.shown) {
      this.replace(this.original)
      this.controller.previewSelection(this.selection)
    }
  }

  private replace(next: PositionedGlyph) {
    const before = this.shown
    this.model.glyph = next
    this.model.glyphs = this.model.glyphs?.map((glyph) =>
      glyph === before ? next : glyph
    )
    this.shown = next
    this.canvas.requestUpdate()
  }
}

const readPaths = (glyphId: string | undefined) => {
  const glyph = useStore.getState().fontData?.glyphs[glyphId ?? '']
  return glyph ? activeLayer(glyph).paths : null
}
