// How thick a stroke is and how wide the white between strokes.

import {
  registerVisualizationLayerDefinition,
  glyphSelector,
} from '@/sceneView/SceneView'
import type { CanvasController } from '@/sceneView/CanvasController'

const FONT =
  'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'

interface Box {
  x: number
  y: number
  width: number
  height: number
}

const LABEL_HEIGHT = 18
const NOTE_HEIGHT = 26
const NOTE_GAP = 16
const TOUCH_GAP = 56
const MARGIN = 8

const clamp = (value: number, least: number, most: number) =>
  Math.max(least, Math.min(value, most))

// Draws in pixels of the screen around a point of the glyph.
const drawPill = (
  { context, magnification }: CanvasController,
  origin: { x: number; y: number },
  box: Box,
  text: string,
  font: string,
  colors: { fill: string; text: string }
) => {
  context.save()
  context.translate(origin.x, origin.y)
  context.scale(1 / magnification, -1 / magnification)
  context.fillStyle = colors.fill
  context.beginPath()
  context.roundRect(box.x, box.y, box.width, box.height, 4)
  context.fill()
  context.font = font
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.fillStyle = colors.text
  context.fillText(text, box.x + box.width / 2, box.y + box.height / 2 + 1)
  context.restore()
}

const measureText = (
  context: CanvasRenderingContext2D,
  text: string,
  font: string
) => {
  context.save()
  context.font = font
  const { width } = context.measureText(text)
  context.restore()
  return width
}

const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height

const PROBE_STEP = 24

// Windows and bars lie over the canvas.
const isCoveredOn = (canvas: HTMLCanvasElement) => {
  const { left, top } = canvas.getBoundingClientRect()
  return ({ x, y, width, height }: Box) => {
    const count = Math.ceil(width / PROBE_STEP)
    return Array.from({ length: count + 1 }, (_, index) => index).some(
      (index) =>
        [y, y + height].some((edge) => {
          const found = canvas.ownerDocument.elementFromPoint(
            left + x + (width * index) / count,
            top + edge
          )
          return found !== null && found !== canvas
        })
    )
  }
}

// Beside the place that is measured, where it covers no number of the line and
// nothing covers it.
export const placeNote = (
  place: { x: number; y: number },
  width: number,
  isAbove: boolean,
  canvas: { width: number; height: number },
  taken: Box[],
  isCovered: (box: Box) => boolean = () => false
): Box | null => {
  const isShown =
    place.x >= 0 &&
    place.x <= canvas.width &&
    place.y >= 0 &&
    place.y <= canvas.height
  if (!isShown) return null

  const right = place.x + NOTE_GAP
  const left = place.x - NOTE_GAP - width
  const above = place.y - NOTE_HEIGHT - NOTE_GAP
  const below = place.y + NOTE_GAP
  const middle = place.x - width / 2
  const overHand = place.y - NOTE_HEIGHT - TOUCH_GAP
  const besideHand = place.y - NOTE_HEIGHT / 2
  const corners = isAbove
    ? ([
        [middle, overHand],
        [right, overHand],
        [left, overHand],
        [place.x + TOUCH_GAP, besideHand],
        [place.x - TOUCH_GAP - width, besideHand],
      ] as const)
    : ([
        [right, above],
        [left, above],
        [right, below],
        [left, below],
      ] as const)
  const boxes = corners.map(([x, y]) => ({
    x: clamp(x, MARGIN, canvas.width - width - MARGIN),
    y: clamp(y, MARGIN, canvas.height - NOTE_HEIGHT - MARGIN),
    width,
    height: NOTE_HEIGHT,
  }))
  const isUnderPointer = (box: Box) =>
    !isAbove && overlaps(box, { ...place, width: 0, height: 0 })
  const free = boxes.filter((box) => !isUnderPointer(box))
  // Asking what covers a box is slow, so it comes last.
  return (
    free.find(
      (box) => !taken.some((other) => overlaps(other, box)) && !isCovered(box)
    ) ??
    free.find((box) => !isCovered(box)) ??
    free[0] ??
    boxes[0]!
  )
}

registerVisualizationLayerDefinition({
  identifier: 'main.measurement',
  name: 'Measurement',
  // Also of a glyph between masters, which cannot be edited.
  selectionFunc: glyphSelector('selected'),
  zIndex: 700,
  screenParameters: { lineWidth: 1.5, haloWidth: 3.5, dotSize: 3 },
  colors: {
    lineColor: '#C2410C',
    haloColor: '#FFFFFFCC',
    fillColor: '#1A1A1AE6',
    offColor: '#C2410C',
    textColor: '#FFFFFF',
  },
  draw: (canvasController, positionedGlyph, parameters, model) => {
    const measurement = model.measure?.()
    if (!measurement) return
    const { context, magnification } = canvasController
    const pixels = (name: string) =>
      (parameters[name] as number) / magnification
    const color = (name: string) => parameters[name] as string

    context.lineCap = 'round'
    for (const [width, stroke] of [
      ['haloWidth', 'haloColor'],
      ['lineWidth', 'lineColor'],
    ] as const) {
      context.lineWidth = pixels(width)
      context.strokeStyle = color(stroke)
      context.beginPath()
      for (const { start, end } of measurement.lines) {
        context.moveTo(start.x, start.y)
        context.lineTo(end.x, end.y)
      }
      context.stroke()
    }
    context.fillStyle = color('lineColor')
    for (const { start, end } of measurement.lines) {
      for (const { x, y } of [start, end]) {
        context.beginPath()
        context.arc(x, y, pixels('dotSize'), 0, 2 * Math.PI)
        context.fill()
      }
    }

    const { note } = measurement
    const colors = { fill: color('fillColor'), text: color('textColor') }
    const placeOf = ({ x, y }: { x: number; y: number }) =>
      canvasController.canvasPoint({
        x: x + positionedGlyph.x,
        y: y + positionedGlyph.y,
      })

    const taken: Box[] = []
    const labelFont = `500 11px ${FONT}`
    for (const { start, end, text } of measurement.lines) {
      if (!text) continue
      const middle = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }
      const width = measureText(context, text, labelFont) + 10
      const box = {
        x: -width / 2,
        y: -LABEL_HEIGHT / 2,
        width,
        height: LABEL_HEIGHT,
      }
      const place = placeOf(middle)
      const shown = { ...box, x: place.x + box.x, y: place.y + box.y }
      // Seen from afar, numbers on top of each other cannot be read.
      if (taken.some((other) => overlaps(other, shown))) continue
      taken.push(shown)
      drawPill(canvasController, middle, box, text, labelFont, colors)
    }

    if (!note) return
    const noteFont = `600 13px ${FONT}`
    const width = measureText(context, note.text, noteFont) + 16
    const place = placeOf(note)
    const { canvas, canvasWidth, canvasHeight } = canvasController
    const box = placeNote(
      place,
      width,
      note.isAbove,
      { width: canvasWidth, height: canvasHeight },
      taken,
      isCoveredOn(canvas)
    )
    if (!box) return
    drawPill(
      canvasController,
      note,
      { ...box, x: box.x - place.x, y: box.y - place.y },
      note.text,
      noteFont,
      note.isOff ? { ...colors, fill: color('offColor') } : colors
    )
  },
})
