import {
  glyphSelector,
  registerVisualizationLayerDefinition,
} from '@/sceneView/SceneView'
import type { NibSize } from '@/sceneView/types'

const TEXT_GAP = 12
// Beside a larger nib the text could leave the canvas.
const MAX_TEXT_OFFSET = 90

registerVisualizationLayerDefinition({
  identifier: 'main.brush.nib',
  name: 'Brush Nib',
  selectionFunc: glyphSelector('editing'),
  zIndex: 690,
  screenParameters: {
    lineWidth: 1.5,
    haloWidth: 4,
    lineDash: [3, 3],
    fontSize: 14,
  },
  colors: {
    lineColor: '#0B7A8F',
    haloColor: '#FFFFFFCC',
    fillColor: '#00AFC966',
  },
  colorsDarkMode: {
    lineColor: '#25DAF2',
    haloColor: '#0B0F10CC',
    fillColor: '#81E6D966',
  },
  draw: (canvasController, _positionedGlyph, parameters, model) => {
    const nib = model.brushNib?.()
    if (!nib) return
    const { context, magnification } = canvasController
    const pixels = (name: string) =>
      (parameters[name] as number) / magnification
    const color = (name: string) => parameters[name] as string
    const trace = ({ width, height }: NibSize) => {
      context.beginPath()
      context.ellipse(nib.x, nib.y, width / 2, height / 2, 0, 0, 2 * Math.PI)
    }
    const ring = (size: NibSize) => {
      trace(size)
      context.lineWidth = pixels('haloWidth')
      context.strokeStyle = color('haloColor')
      context.stroke()
      context.lineWidth = pixels('lineWidth')
      context.strokeStyle = color('lineColor')
      context.stroke()
    }

    if (nib.text) {
      trace(nib.full)
      context.fillStyle = color('fillColor')
      context.fill()
    }
    ring(nib.full)
    if (nib.light) {
      context.setLineDash(
        (parameters.lineDash as number[]).map((value) => value / magnification)
      )
      ring(nib.light)
      context.setLineDash([])
    }
    if (!nib.text) return

    context.save()
    context.translate(nib.x, nib.y)
    context.scale(1 / magnification, -1 / magnification)
    context.font = `600 ${parameters.fontSize as number}px system-ui, sans-serif`
    context.textBaseline = 'middle'
    context.lineJoin = 'round'
    context.lineWidth = parameters.haloWidth as number
    context.strokeStyle = color('haloColor')
    context.fillStyle = color('lineColor')
    const offset =
      TEXT_GAP + Math.min(MAX_TEXT_OFFSET, (nib.full.width / 2) * magnification)
    context.strokeText(nib.text, offset, 0)
    context.fillText(nib.text, offset, 0)
    context.restore()
  },
})
