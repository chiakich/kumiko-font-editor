// Where the knob is that turns whole contours, in the glyph's own coordinates.

import { parsePointSelection } from '@/lib/glyph/glyphSelection'
import type {
  CanvasController,
  Point,
  Rect,
} from '@/sceneView/CanvasController'
import type { SceneModel } from '@/sceneView/types'

// In pixels. The resize handles and the handles of a thin stroke come first.
const FROM_BOX = 32
const FROM_MIDDLE = 52
const REACH = 12
const TOUCH_REACH = 18
// What the bars over the canvas cover.
const COVERED = { top: 104, bottom: 128, side: 20 }
// There the bars at the top take two rows.
const NARROW = 600
const NARROW_TOP = 140
const COMPARE_BAR = 60

// Null when only some points of a contour are selected.
const readWholeBox = (model: SceneModel): Rect | null => {
  const path = model.glyph?.glyph.path
  const selected = new Set(parsePointSelection(model.selection ?? new Set()))
  if (!path?.getPoint || !path.contourInfo || selected.size < 2) return null
  const box = {
    xMin: Infinity,
    yMin: Infinity,
    xMax: -Infinity,
    yMax: -Infinity,
  }
  let start = 0
  for (const { endPoint } of path.contourInfo) {
    let hasPoints = false
    let isPartial = false
    let isTouched = false
    for (let index = start; index <= endPoint; index += 1) {
      const point = path.getPoint(index)
      const isSelected = selected.has(index)
      const isOnCurve = point?.type === 'onCurve'
      if (isOnCurve && !hasPoints) {
        hasPoints = true
        isPartial = false
      }
      isTouched ||= isSelected
      // A contour of handles alone needs them all.
      if (!isSelected && (isOnCurve || !hasPoints)) isPartial = true
      if (point && isSelected) {
        box.xMin = Math.min(box.xMin, point.x)
        box.yMin = Math.min(box.yMin, point.y)
        box.xMax = Math.max(box.xMax, point.x)
        box.yMax = Math.max(box.yMax, point.y)
      }
    }
    if (isTouched && isPartial) return null
    start = endPoint + 1
  }
  return box.xMax > box.xMin || box.yMax > box.yMin ? box : null
}

export interface TurnKnob extends Point {
  // Where its line to the selection ends.
  foot: Point
}

// Null when there is nothing to turn or no room for it.
export const findTurnKnob = (
  model: SceneModel,
  canvas: CanvasController
): TurnKnob | null => {
  if (
    model.activeToolIdentifier !== 'pointer' ||
    !model.canEdit ||
    model.selectionRect ||
    model.selectedPathHit
  ) {
    return null
  }
  const box = readWholeBox(model)
  if (!box) return null
  const { magnification } = canvas
  const middle = {
    x: (box.xMin + box.xMax) / 2,
    y: (box.yMin + box.yMax) / 2,
  }
  const away = (size: number) =>
    Math.max(size / 2 + FROM_BOX / magnification, FROM_MIDDLE / magnification)
  const [awayX, awayY] = [away(box.xMax - box.xMin), away(box.yMax - box.yMin)]
  const { x: left, y: top } = model.glyph!
  const coveredTop =
    (canvas.canvasWidth < NARROW ? NARROW_TOP : COVERED.top) +
    (model.comparedGlyph ? COMPARE_BAR : 0)
  const isInView = ({ x, y }: Point) => {
    const place = canvas.canvasPoint({ x: x + left, y: y + top })
    return (
      place.x >= COVERED.side &&
      place.x <= canvas.canvasWidth - COVERED.side &&
      place.y >= coveredTop &&
      place.y <= canvas.canvasHeight - COVERED.bottom
    )
  }
  const knobs: TurnKnob[] = [
    { x: middle.x, y: middle.y + awayY, foot: { x: middle.x, y: box.yMax } },
    { x: middle.x, y: middle.y - awayY, foot: { x: middle.x, y: box.yMin } },
    { x: middle.x + awayX, y: middle.y, foot: { x: box.xMax, y: middle.y } },
    { x: middle.x - awayX, y: middle.y, foot: { x: box.xMin, y: middle.y } },
  ]
  const knob = knobs.find(isInView)
  if (!knob) return null
  // A single stroke is shown without a box.
  return model.selectionTransformBounds ? knob : { ...knob, foot: middle }
}

export const isOnTurnKnob = (
  model: SceneModel,
  canvas: CanvasController,
  point: Point,
  isTouch = false,
  // How far the nearest other handle is, which wins unless the knob is nearer.
  otherHandle = Infinity
) => {
  const knob = findTurnKnob(model, canvas)
  if (!knob) return false
  const away = Math.hypot(point.x - knob.x, point.y - knob.y)
  const reach = (isTouch ? TOUCH_REACH : REACH) / canvas.magnification
  return away <= reach && away < otherHandle
}
