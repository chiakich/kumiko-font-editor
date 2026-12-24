import {
  glyphSelector,
  registerVisualizationLayerDefinition,
} from '@/sceneView/SceneView'

// White that a dragged stroke makes equal, with its size.
registerVisualizationLayerDefinition({
  identifier: 'main.gap.marks',
  name: 'Equal Gaps',
  selectionFunc: glyphSelector('editing'),
  zIndex: 620,
  screenParameters: { lineWidth: 1.5, tick: 5, fontSize: 12 },
  colors: { markColor: '#0B7A8F' },
  colorsDarkMode: { markColor: '#25DAF2' },
  draw: ({ context, magnification }, _glyph, parameters, model) => {
    if (!model.gapMarks?.length || model.activeToolIdentifier !== 'pointer') {
      return
    }
    const color = parameters.markColor as string
    const tick = (parameters.tick as number) / magnification
    context.save()
    context.strokeStyle = color
    context.fillStyle = color
    context.lineWidth = (parameters.lineWidth as number) / magnification
    for (const { axis, from, to, across, size } of model.gapMarks) {
      const isUpright = axis === 'y'
      const line = (start: [number, number], end: [number, number]) => {
        context.beginPath()
        context.moveTo(...(isUpright ? start : ([start[1], start[0]] as const)))
        context.lineTo(...(isUpright ? end : ([end[1], end[0]] as const)))
        context.stroke()
      }
      line([across, from], [across, to])
      for (const end of [from, to]) {
        line([across - tick, end], [across + tick, end])
      }
      const middle = (from + to) / 2
      context.save()
      context.translate(
        isUpright ? across : middle,
        isUpright ? middle : across
      )
      context.scale(1 / magnification, -1 / magnification)
      context.font = `600 ${parameters.fontSize as number}px system-ui, sans-serif`
      context.textAlign = isUpright ? 'left' : 'center'
      context.textBaseline = isUpright ? 'middle' : 'bottom'
      context.fillText(String(size), isUpright ? 8 : 0, isUpright ? 0 : -8)
      context.restore()
    }
    context.restore()
  },
})
