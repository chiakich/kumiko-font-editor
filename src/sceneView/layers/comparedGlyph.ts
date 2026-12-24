// Another character of the font, behind the one that is edited.

import {
  registerVisualizationLayerDefinition,
  glyphSelector,
} from '@/sceneView/SceneView'
import type { CanvasController } from '@/sceneView/CanvasController'
import type { SceneModel } from '@/sceneView/types'

const LINE_COLOR = '#2B8A3E'

const strokeOutline = (
  { context, magnification }: CanvasController,
  { outline, x, y }: NonNullable<SceneModel['comparedGlyph']>,
  parameters: Record<string, number | number[] | string>
) => {
  context.translate(x, y)
  context.strokeStyle = parameters.strokeColor as string
  context.lineWidth = (parameters.strokeWidth as number) / magnification
  context.stroke(outline)
}

registerVisualizationLayerDefinition({
  identifier: 'main.compared.glyph',
  name: 'Compared Glyph',
  selectionFunc: glyphSelector('selected'),
  // Above the picture that is traced, below the outline that is edited.
  zIndex: 130,
  screenParameters: { strokeWidth: 1 },
  colors: { fillColor: '#2F9E4440', strokeColor: LINE_COLOR },
  draw: (canvasController, _glyph, parameters, { comparedGlyph }) => {
    if (!comparedGlyph) return
    strokeOutline(canvasController, comparedGlyph, parameters)
    canvasController.context.fillStyle = parameters.fillColor as string
    for (const fill of comparedGlyph.fills) {
      canvasController.context.fill(fill)
    }
  },
})

registerVisualizationLayerDefinition({
  identifier: 'main.compared.glyph.outline',
  name: 'Compared Glyph Outline',
  selectionFunc: glyphSelector('selected'),
  zIndex: 505,
  screenParameters: { strokeWidth: 1.5 },
  colors: { strokeColor: '#51CF66' },
  draw: (canvasController, { isEditing }, parameters, model) => {
    // Everywhere else the drawing is nearly transparent.
    const isSolid = !isEditing || model.activeToolIdentifier === 'hand'
    if (model.comparedGlyph && isSolid) {
      strokeOutline(canvasController, model.comparedGlyph, parameters)
    }
  },
})
