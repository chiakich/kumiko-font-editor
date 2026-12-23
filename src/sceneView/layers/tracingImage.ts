// A drawing that the user traces, behind the outline of the editing glyph.

import {
  registerVisualizationLayerDefinition,
  glyphSelector,
} from '@/sceneView/SceneView'

registerVisualizationLayerDefinition({
  identifier: 'main.tracing.image',
  name: 'Tracing Image',
  selectionFunc: glyphSelector('editing'),
  zIndex: 105,
  colors: {},
  draw: ({ context }, _positionedGlyph, _parameters, { tracingImage }) => {
    if (!tracingImage) return
    const { picture, box, opacity } = tracingImage
    context.globalAlpha = opacity
    context.scale(1, -1)
    context.drawImage(
      picture,
      box.x,
      -box.y - box.height,
      box.width,
      box.height
    )
  },
})

registerVisualizationLayerDefinition({
  identifier: 'main.tracing.frame',
  name: 'Tracing Image Frame',
  selectionFunc: glyphSelector('editing'),
  zIndex: 900,
  screenParameters: { strokeWidth: 2, handleSize: 12 },
  colors: { strokeColor: '#e8590c', handleColor: '#ffffff' },
  draw: (canvasController, _positionedGlyph, parameters, { tracingImage }) => {
    if (!tracingImage?.isAdjusting) return
    const { context, magnification } = canvasController
    const { x, y, width, height } = tracingImage.box
    const size = (parameters.handleSize as number) / magnification
    context.strokeStyle = parameters.strokeColor as string
    context.fillStyle = parameters.handleColor as string
    context.lineWidth = (parameters.strokeWidth as number) / magnification
    context.strokeRect(x, y, width, height)
    for (const cornerX of [x, x + width]) {
      for (const cornerY of [y, y + height]) {
        context.beginPath()
        context.rect(cornerX - size / 2, cornerY - size / 2, size, size)
        context.fill()
        context.stroke()
      }
    }
  },
})
