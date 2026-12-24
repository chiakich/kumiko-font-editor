import type { Point } from '@/sceneView/CanvasController'
import { findTurnKnob } from '@/sceneView/turnKnob'
import {
  glyphSelector,
  registerVisualizationLayerDefinition,
} from '@/sceneView/SceneView'

const TAU = Math.PI * 2

registerVisualizationLayerDefinition({
  identifier: 'main.selection.turn',
  name: 'Turning Handle',
  selectionFunc: glyphSelector('editing'),
  zIndex: 620,
  screenParameters: {
    strokeWidth: 1,
    knobSize: 8,
    arrowSize: 4,
    pivotSize: 4,
    fontSize: 13,
  },
  colors: {
    lineColor: '#0B7A8F',
    fillColor: '#FFFFFF',
    labelColor: '#080B0D',
    textColor: '#FFFFFF',
  },
  draw: (canvas, _glyph, parameters, model) => {
    const { context, magnification } = canvas
    const pixels = (key: string) =>
      (parameters[key] as number) / (key === 'fontSize' ? 1 : magnification)
    const color = (key: string) => parameters[key] as string
    const line = (from: Point, to: Point) => {
      context.beginPath()
      context.moveTo(from.x, from.y)
      context.lineTo(to.x, to.y)
      context.stroke()
    }
    context.strokeStyle = color('lineColor')
    context.fillStyle = color('fillColor')
    context.lineWidth = pixels('strokeWidth')

    if (model.turning) {
      const { pivot, pointer, label } = model.turning
      const size = pixels('pivotSize')
      line(pivot, pointer)
      line({ x: pivot.x - size, y: pivot.y }, { x: pivot.x + size, y: pivot.y })
      line({ x: pivot.x, y: pivot.y - size }, { x: pivot.x, y: pivot.y + size })
      context.save()
      context.translate(pointer.x, pointer.y)
      context.scale(1 / magnification, -1 / magnification)
      context.font = `600 ${pixels('fontSize')}px system-ui, sans-serif`
      const width = context.measureText(label).width
      context.fillStyle = color('labelColor')
      // Above the finger that turns it.
      context.fillRect(-width / 2 - 6, -50, width + 12, 22)
      context.fillStyle = color('textColor')
      context.fillText(label, -width / 2, -34)
      context.restore()
      return
    }

    const knob = findTurnKnob(model, canvas)
    if (!knob) return
    line(knob.foot, knob)
    context.beginPath()
    context.arc(knob.x, knob.y, pixels('knobSize'), 0, TAU)
    context.fill()
    context.stroke()
    // An arrow that goes round.
    const size = pixels('arrowSize')
    context.beginPath()
    context.arc(knob.x, knob.y, size, TAU * 0.05, TAU * 0.8)
    context.stroke()
    context.fillStyle = color('lineColor')
    context.beginPath()
    context.moveTo(knob.x + size * 1.7, knob.y + size * 0.1)
    context.lineTo(knob.x + size * 0.3, knob.y + size * 0.1)
    context.lineTo(knob.x + size, knob.y + size)
    context.fill()
  },
})
