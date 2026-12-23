import { getGuidelineVectors, isSameGuideline } from '@/domain'
import type { CanvasController } from '@/sceneView/CanvasController'
import {
  glyphSelector,
  registerVisualizationLayerDefinition,
} from '@/sceneView/SceneView'
import type { PositionedGlyph, SceneModel } from '@/sceneView/SceneView'
import type { GuidelineData } from '@/sceneView/types'

interface Box {
  xMin: number
  yMin: number
  xMax: number
  yMax: number
}

// The part of an endless line inside the box, from the left or the bottom.
export const clipGuideline = (
  { x, y, angle }: Pick<GuidelineData, 'x' | 'y' | 'angle'>,
  box: Box
) => {
  const { along } = getGuidelineVectors(angle)
  let from = -Infinity
  let to = Infinity
  for (const [start, step, min, max] of [
    [x, along.x, box.xMin, box.xMax],
    [y, along.y, box.yMin, box.yMax],
  ]) {
    if (Math.abs(step) < 1e-9) {
      if (start < min || start > max) return null
      continue
    }
    const ends = [(min - start) / step, (max - start) / step]
    from = Math.max(from, Math.min(...ends))
    to = Math.min(to, Math.max(...ends))
  }
  if (from >= to) return null
  const ends = [from, to].map((distance) => ({
    x: x + along.x * distance,
    y: y + along.y * distance,
  }))
  const isForward =
    ends[0].x < ends[1].x || (ends[0].x === ends[1].x && ends[0].y < ends[1].y)
  return isForward ? ends : ends.reverse()
}

const MAX_NAME_LENGTH = 24

export const shortenName = (name: string) => {
  const characters = Array.from(name)
  return characters.length > MAX_NAME_LENGTH
    ? `${characters.slice(0, MAX_NAME_LENGTH - 1).join('')}…`
    : name
}

const drawName = (
  { context, onePixelUnit }: CanvasController,
  guide: GuidelineData,
  text: string,
  at: { x: number; y: number },
  color: string,
  fontSize: number
) => {
  const { along } = getGuidelineVectors(guide.angle)
  const isUpright = Math.abs(along.x) < 1e-9
  context.save()
  context.translate(at.x, at.y)
  context.rotate(
    isUpright ? Math.PI / 2 : Math.atan2(along.y, along.x) % Math.PI
  )
  if (!isUpright && along.x < 0) context.rotate(Math.PI)
  context.scale(onePixelUnit, -onePixelUnit)
  context.font = `${fontSize}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`
  context.textAlign = 'left'
  context.textBaseline = 'alphabetic'
  context.fillStyle = color
  context.fillText(text, 0, -4)
  context.restore()
}

registerVisualizationLayerDefinition({
  identifier: 'main.guidelines',
  name: 'Guidelines',
  selectionFunc: glyphSelector('editing'),
  zIndex: 510,
  screenParameters: {
    strokeWidth: 1,
    activeStrokeWidth: 2,
    originRadius: 3.5,
    fontSize: 11,
    nameInset: 72,
  },
  colors: { glyphColor: '#8B5CF6', fontColor: '#E5484D' },
  draw: (
    controller: CanvasController,
    positionedGlyph: PositionedGlyph,
    parameters: Record<string, number | number[] | string>,
    model: SceneModel
  ) => {
    if (model.activeToolIdentifier === 'hand') return
    const { context, onePixelUnit } = controller
    const view = controller.getViewBox()
    const box = {
      xMin: view.xMin - positionedGlyph.x,
      xMax: view.xMax - positionedGlyph.x,
      yMin: view.yMin - positionedGlyph.y,
      yMax: view.yMax - positionedGlyph.y,
    }
    for (const item of positionedGlyph.glyph.guidelines ?? []) {
      const dragged = model.draggedGuideline
      const guide = isSameGuideline(dragged, item)
        ? { ...item, x: dragged!.x, y: dragged!.y }
        : item
      const ends = clipGuideline(guide, box)
      if (!ends) continue
      const isSelected = isSameGuideline(model.selectedGuideline, item)
      const isActive =
        isSelected ||
        isSameGuideline(model.hoveredGuideline, item) ||
        guide !== item
      const color = parameters[
        guide.scope === 'font' ? 'fontColor' : 'glyphColor'
      ] as string
      context.strokeStyle = color
      context.globalAlpha = isActive ? 1 : 0.7
      context.lineWidth =
        onePixelUnit *
        (parameters[isActive ? 'activeStrokeWidth' : 'strokeWidth'] as number)
      context.beginPath()
      context.moveTo(ends[0].x, ends[0].y)
      context.lineTo(ends[1].x, ends[1].y)
      context.stroke()
      if (isSelected) {
        context.fillStyle = color
        context.beginPath()
        context.arc(
          guide.x,
          guide.y,
          onePixelUnit * (parameters.originRadius as number),
          0,
          Math.PI * 2
        )
        context.fill()
      }
      if (guide.name) {
        const { along } = getGuidelineVectors(guide.angle)
        const inset = onePixelUnit * (parameters.nameInset as number)
        const sign = along.x < 0 || (along.x === 0 && along.y < 0) ? -1 : 1
        drawName(
          controller,
          guide,
          shortenName(guide.name),
          {
            x: ends[0].x + along.x * sign * inset,
            y: ends[0].y + along.y * sign * inset,
          },
          color,
          parameters.fontSize as number
        )
      }
      context.globalAlpha = 1
    }
  },
})
