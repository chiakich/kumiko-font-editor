export interface Point {
  x: number
  y: number
}

export interface CanvasView {
  size: { width: number; height: number }
  viewport: { zoom: number; pan: Point }
  // Where the glyph is in the line of text.
  origin: Point
}

export const PIN_SIZE = 22
const TOUCH_MARGIN = 9
const EDGE = 8
const BOX_WIDTH = 280
// Kept free of the box when it cannot be beside the pin.
const PIN_GAP = 6

export const toCanvasPoint = (
  { x, y }: Point,
  { size, viewport, origin }: CanvasView
): Point => ({
  x: size.width / 2 + viewport.pan.x + (origin.x + x) * viewport.zoom,
  y: size.height / 2 + viewport.pan.y - (origin.y + y) * viewport.zoom,
})

export const toGlyphPoint = (
  { x, y }: Point,
  { size, viewport, origin }: CanvasView
): Point => ({
  x: Math.round(
    (x - size.width / 2 - viewport.pan.x) / viewport.zoom - origin.x
  ),
  y: Math.round(
    (size.height / 2 + viewport.pan.y - y) / viewport.zoom - origin.y
  ),
})

// A pin stands on its place with its lower left corner.
export const isInPin = (point: Point, place: Point, isTouch: boolean) => {
  const margin = isTouch ? TOUCH_MARGIN : 0
  return (
    point.x >= place.x - margin &&
    point.x <= place.x + PIN_SIZE + margin &&
    point.y >= place.y - PIN_SIZE - margin &&
    point.y <= place.y + margin
  )
}

const clamp = (value: number, least: number, most: number) =>
  Math.max(least, Math.min(value, most))

export const placeCommentBox = (
  pin: Point,
  size: { width: number; height: number }
) => {
  const width = Math.min(BOX_WIDTH, size.width - 2 * EDGE)
  const right = pin.x + PIN_SIZE + PIN_GAP
  const left = pin.x - PIN_GAP - width
  const isRight = right + width <= size.width - EDGE
  const isBeside = isRight || left >= EDGE
  const isUpper = pin.y < size.height / 2
  const nearEdge = isUpper
    ? isBeside
      ? pin.y - PIN_SIZE
      : pin.y + PIN_GAP
    : isBeside
      ? size.height - pin.y
      : size.height - pin.y + PIN_SIZE + PIN_GAP
  const offset = clamp(nearEdge, EDGE, size.height / 2 + PIN_SIZE + PIN_GAP)
  return {
    left: clamp(
      isRight ? right : isBeside ? left : pin.x - width / 2,
      EDGE,
      Math.max(EDGE, size.width - width - EDGE)
    ),
    width,
    maxHeight: size.height - offset - EDGE,
    ...(isUpper ? { top: offset } : { bottom: offset }),
  }
}

// How far the view has to move to show a place, with room for the box.
export const getMoveIntoView = (
  pin: Point,
  { width, height }: { width: number; height: number }
): Point => {
  const margin = Math.min(64, width / 4, height / 4)
  const isInView =
    pin.x >= margin &&
    pin.x <= width - margin &&
    pin.y >= margin &&
    pin.y <= height - margin
  return isInView
    ? { x: 0, y: 0 }
    : { x: width / 2 - pin.x, y: height / 2 - pin.y }
}
