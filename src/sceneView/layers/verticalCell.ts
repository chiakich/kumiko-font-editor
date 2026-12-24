import {
  registerVisualizationLayerDefinition,
  glyphSelector,
} from '@/sceneView/SceneView'
import type { CanvasController } from '@/sceneView/CanvasController'
import type { PositionedGlyph, SceneModel } from '@/sceneView/SceneView'
import { getShownBearings } from '@/sceneView/cellBearings'
import { GRIP_HEIGHT, GRIP_WIDTH, listCellGrips } from '@/sceneView/cellGrips'

type Parameters = Record<string, number | number[] | string>

const screenLength = ({ magnification }: CanvasController, value: unknown) =>
  (value as number) / magnification

const strokeLines = (
  context: CanvasRenderingContext2D,
  lines: Array<[number, number, number, number]>
) => {
  context.beginPath()
  for (const [x1, y1, x2, y2] of lines) {
    context.moveTo(x1, y1)
    context.lineTo(x2, y2)
  }
  context.stroke()
}

registerVisualizationLayerDefinition({
  identifier: 'main.vertical.cell',
  name: 'Vertical Cell',
  selectionFunc: glyphSelector('editing'),
  userSwitchable: true,
  defaultOn: true,
  zIndex: 100,
  screenParameters: { strokeWidth: 1, edgeWidth: 1.5, dashArray: [6, 6] },
  colors: { strokeColor: '#252B2E5C', edgeColor: '#00AFC9' },
  draw: (
    canvasController: CanvasController,
    positionedGlyph: PositionedGlyph,
    parameters: Parameters
  ) => {
    const { vertical, glyph } = positionedGlyph
    if (!vertical) return
    const context = canvasController.context
    const middle = glyph.xAdvance / 2
    const half = Math.max(vertical.unitsPerEm, glyph.xAdvance) / 2
    const [left, right] = [middle - half, middle + half]
    const bottom = vertical.top - vertical.height
    const centre = vertical.top - vertical.height / 2

    context.save()
    context.strokeStyle = parameters.strokeColor as string
    context.lineWidth = screenLength(canvasController, parameters.strokeWidth)
    strokeLines(context, [
      [left, vertical.top, left, bottom],
      [right, vertical.top, right, bottom],
    ])
    context.setLineDash(
      (parameters.dashArray as number[]).map((length) =>
        screenLength(canvasController, length)
      )
    )
    strokeLines(context, [
      [middle, vertical.top, middle, bottom],
      [left, centre, right, centre],
    ])
    context.setLineDash([])
    context.strokeStyle = parameters.edgeColor as string
    context.lineWidth = screenLength(canvasController, parameters.edgeWidth)
    strokeLines(context, [
      [left, vertical.top, right, vertical.top],
      [left, bottom, right, bottom],
    ])
    context.restore()
  },
})

// Drawn over the neighbours, as they can be taken hold of.
registerVisualizationLayerDefinition({
  identifier: 'main.vertical.grips',
  name: 'Vertical Bearings',
  selectionFunc: glyphSelector('editing'),
  userSwitchable: true,
  defaultOn: true,
  zIndex: 560,
  screenParameters: { fontSize: 12, radius: 4, strokeWidth: 1 },
  colors: {
    fillColor: '#FFFFFFF2',
    activeColor: '#25DAF2',
    borderColor: '#00AFC9',
    textColor: '#252B2E',
    activeTextColor: '#111827',
  },
  draw: (
    canvasController: CanvasController,
    positionedGlyph: PositionedGlyph,
    parameters: Parameters,
    model: SceneModel
  ) => {
    const { vertical } = positionedGlyph
    if (!vertical || !model.cellLabels) return
    const bearings = getShownBearings(positionedGlyph)
    if (!bearings) return
    const { context } = canvasController
    const unit = screenLength(canvasController, 1)

    context.save()
    context.scale(1, -1)
    context.font = `${(parameters.fontSize as number) * unit}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.lineWidth = screenLength(canvasController, parameters.strokeWidth)
    for (const { side, x, y } of listCellGrips(
      positionedGlyph,
      canvasController
    )) {
      const isActive = model.activeCellSide === side
      context.fillStyle = (
        isActive ? parameters.activeColor : parameters.fillColor
      ) as string
      context.strokeStyle = parameters.borderColor as string
      context.beginPath()
      const box = [
        x,
        -y - (GRIP_HEIGHT / 2) * unit,
        GRIP_WIDTH * unit,
        GRIP_HEIGHT * unit,
      ] as const
      if (context.roundRect) {
        context.roundRect(...box, (parameters.radius as number) * unit)
      } else {
        context.rect(...box)
      }
      context.fill()
      context.stroke()
      context.fillStyle = (
        isActive ? parameters.activeTextColor : parameters.textColor
      ) as string
      context.fillText(
        `${model.cellLabels[side]} ${bearings[side]}`,
        x + (GRIP_WIDTH / 2) * unit,
        -y
      )
    }
    context.restore()
  },
})
