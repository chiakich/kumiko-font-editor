// The outline and its points as they were, behind a change that is only shown.

import {
  registerVisualizationLayerDefinition,
  glyphSelector,
} from '@/sceneView/SceneView'

registerVisualizationLayerDefinition({
  identifier: 'main.before.outline',
  name: 'Outline Before',
  selectionFunc: glyphSelector('editing'),
  // Below the outline that is edited.
  zIndex: 499,
  screenParameters: { strokeWidth: 5, pointSize: 5 },
  colors: { strokeColor: '#FF6B6B99', pointColor: '#E03131' },
  colorsDarkMode: { strokeColor: '#FF878799', pointColor: '#FF8787' },
  draw: ({ context, magnification }, { before }, parameters) => {
    if (!before) return
    context.strokeStyle = parameters.strokeColor as string
    context.lineWidth = (parameters.strokeWidth as number) / magnification
    context.stroke(before.toPath2D())
    const size = (parameters.pointSize as number) / magnification
    context.fillStyle = parameters.pointColor as string
    for (const { x, y, type } of before.iterPoints()) {
      if (type && type !== 'onCurve') continue
      context.fillRect(x - size / 2, y - size / 2, size, size)
    }
  },
})
