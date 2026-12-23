import {
  getEditableStrokes,
  getOnlySelectedStroke,
  getSelectedStrokes,
  getStrokeHandles,
  type ShownStroke,
} from '@/lib/strokes/shownStrokes'
import { listSegments } from '@/lib/strokes/strokeLine'
import type { CanvasController } from '@/sceneView/CanvasController'
import {
  glyphSelector,
  registerVisualizationLayerDefinition,
} from '@/sceneView/SceneView'
import type { PositionedGlyph, SceneModel } from '@/sceneView/SceneView'

const TAU = Math.PI * 2

const traceLine = (
  context: CanvasRenderingContext2D,
  { stroke }: ShownStroke
) => {
  context.beginPath()
  listSegments(stroke.line).forEach(({ curve }, index) => {
    const [start, ...rest] = curve
    if (index === 0) context.moveTo(start!.x, start!.y)
    if (rest.length === 3) {
      context.bezierCurveTo(
        rest[0]!.x,
        rest[0]!.y,
        rest[1]!.x,
        rest[1]!.y,
        rest[2]!.x,
        rest[2]!.y
      )
    } else {
      context.lineTo(rest[0]!.x, rest[0]!.y)
    }
  })
}

// While a stroke is dragged, only its outline has moved so far.
const withPlace = (
  context: CanvasRenderingContext2D,
  glyph: PositionedGlyph,
  { firstPoint, origin }: ShownStroke,
  draw: () => void
) => {
  const first = glyph.glyph.path.getPoint?.(firstPoint) ?? origin
  context.save()
  context.translate(first.x - origin.x, first.y - origin.y)
  draw()
  context.restore()
}

registerVisualizationLayerDefinition({
  identifier: 'main.strokes',
  name: 'Stroke Centre Lines',
  selectionFunc: glyphSelector('editing'),
  zIndex: 610,
  screenParameters: {
    lineWidth: 1.5,
    lineDash: [5, 4],
    pointSize: 5,
    handleSize: 3.5,
    bendSize: 3.5,
    weightSize: 5,
    ringWidth: 1.5,
    fontSize: 13,
  },
  colors: {
    lineColor: '#667064',
    selectedColor: '#0B7A8F',
    fillColor: '#FFFFFF',
    activeColor: '#F7EB40',
    textColor: '#080B0D',
  },
  colorsDarkMode: {
    lineColor: '#9AA59A',
    selectedColor: '#25DAF2',
    fillColor: '#0B0F10',
    activeColor: '#F7EB40',
    textColor: '#FFFFFF',
  },
  draw: (
    canvasController: CanvasController,
    positionedGlyph: PositionedGlyph,
    parameters: Record<string, number | number[] | string>,
    model: SceneModel
  ) => {
    const strokes = getEditableStrokes({ ...model, glyph: positionedGlyph })
    if (strokes.length === 0) return

    const { context, magnification } = canvasController
    const pixels = (name: string) =>
      (parameters[name] as number) / magnification
    const color = (name: string) => parameters[name] as string
    const selection = model.selection ?? new Set<string>()
    const selected = new Set([
      ...getSelectedStrokes(strokes, selection),
      ...getSelectedStrokes(strokes, model.hoverSelection ?? new Set()),
    ])
    const only =
      model.activeToolIdentifier === 'pointer'
        ? getOnlySelectedStroke(strokes, selection)
        : null

    context.lineWidth = pixels('lineWidth')
    context.setLineDash(
      (parameters.lineDash as number[]).map((value) => value / magnification)
    )
    for (const shown of strokes) {
      if (shown === only) continue
      withPlace(context, positionedGlyph, shown, () => {
        context.strokeStyle = color(
          selected.has(shown) ? 'selectedColor' : 'lineColor'
        )
        traceLine(context, shown)
        context.stroke()
      })
    }
    context.setLineDash([])
    if (!only) return

    withPlace(context, positionedGlyph, only, () => {
      const { stroke } = only
      const dot = (
        x: number,
        y: number,
        size: number,
        fill: string,
        isSquare = false
      ) => {
        context.beginPath()
        if (isSquare) context.rect(x - size, y - size, size * 2, size * 2)
        else context.arc(x, y, size, 0, TAU)
        context.fillStyle = fill
        context.fill()
        context.stroke()
      }
      context.strokeStyle = color('selectedColor')
      context.lineWidth = pixels('lineWidth')
      traceLine(context, only)
      context.stroke()

      const { weights, bends } = getStrokeHandles(stroke, magnification)
      context.lineWidth = pixels('ringWidth') / 1.5
      for (const { curve } of listSegments(stroke.line)) {
        if (curve.length !== 4) continue
        context.beginPath()
        context.moveTo(curve[0]!.x, curve[0]!.y)
        context.lineTo(curve[1]!.x, curve[1]!.y)
        context.moveTo(curve[3]!.x, curve[3]!.y)
        context.lineTo(curve[2]!.x, curve[2]!.y)
        context.stroke()
      }
      context.beginPath()
      context.moveTo(weights[0]!.x, weights[0]!.y)
      context.lineTo(weights[1]!.x, weights[1]!.y)
      context.stroke()

      context.lineWidth = pixels('ringWidth')
      for (const { x, y } of bends) {
        dot(x, y, pixels('bendSize'), color('fillColor'))
      }
      for (const { x, y } of weights) {
        context.save()
        context.translate(x, y)
        context.rotate(Math.PI / 4)
        dot(0, 0, pixels('weightSize') * 0.8, color('activeColor'), true)
        context.restore()
      }
      stroke.line.forEach(({ x, y, kind, smooth }, index) => {
        const isActive =
          model.activeStrokePoint?.pathId === only.pathId &&
          model.activeStrokePoint.index === index
        const isHandle = kind === 'offcurve'
        dot(
          x,
          y,
          pixels(isHandle ? 'handleSize' : 'pointSize'),
          color(isActive ? 'activeColor' : 'selectedColor'),
          !isHandle && !smooth
        )
      })

      if (model.strokeLabel) {
        const { text, x, y } = model.strokeLabel
        context.save()
        context.translate(x, y)
        context.scale(1 / magnification, -1 / magnification)
        context.font = `600 ${parameters.fontSize as number}px system-ui, sans-serif`
        context.fillStyle = color('textColor')
        context.fillText(text, 14, -12)
        context.restore()
      }
    })
  },
})
