import type { StructureBaseline } from '@/lib/qualityCheck/structureMetrics'
import { FULL_SIZE, type SheetPlace } from '@/lib/tracingImage/sheetPlace'

export interface Size {
  width: number
  height: number
}

// In font units, from the bottom left corner.
export interface TracingBox extends Size {
  x: number
  y: number
}

export interface Bounds {
  xMin: number
  yMin: number
  xMax: number
  yMax: number
}

export type TracingCorner = 'nw' | 'ne' | 'se' | 'sw'

const EMPTY_MARGIN = 0.08
const SAME_SHAPE = 1.35
const MIN_SIZE = 20

export const fitInside = (size: Size, bounds: Bounds): TracingBox => {
  const scale = Math.min(
    (bounds.xMax - bounds.xMin) / size.width,
    (bounds.yMax - bounds.yMin) / size.height
  )
  const width = size.width * scale
  const height = size.height * scale
  return {
    x: (bounds.xMin + bounds.xMax - width) / 2,
    y: (bounds.yMin + bounds.yMax - height) / 2,
    width,
    height,
  }
}

const isRoom = (bounds: Bounds | null | undefined): bounds is Bounds =>
  !!bounds && bounds.xMax - bounds.xMin > 1 && bounds.yMax - bounds.yMin > 1

// A single stroke of an unfinished character must not set the size.
const isLike = (size: Size, bounds: Bounds) => {
  const ratio =
    size.width /
    size.height /
    ((bounds.xMax - bounds.xMin) / (bounds.yMax - bounds.yMin))
  return Math.max(ratio, 1 / ratio) < SAME_SHAPE
}

const longSide = ({ width, height }: Size) => Math.max(width, height)

const moveInside = (box: TracingBox, bounds: Bounds): TracingBox => ({
  ...box,
  x: Math.max(bounds.xMin, Math.min(bounds.xMax - box.width, box.x)),
  y: Math.max(bounds.yMin, Math.min(bounds.yMax - box.height, box.y)),
})

const placeAsOnSheet = (
  size: Size,
  sheet: SheetPlace,
  face: Bounds,
  own: TracingBox
) => {
  const unit = Math.min(face.xMax - face.xMin, face.yMax - face.yMin)
  const scale = (unit * sheet.scale) / longSide(size)
  const width = size.width * scale
  const height = size.height * scale
  const middle = (low: number, high: number, offset: number) =>
    (low + high) / 2 + offset * unit
  const x =
    sheet.x === null
      ? own.x + own.width / 2
      : middle(face.xMin, face.xMax, sheet.x)
  const y =
    sheet.y === null
      ? own.y + own.height / 2
      : middle(face.yMin, face.yMax, sheet.y)
  return moveInside(
    { x: x - width / 2, y: y - height / 2, width, height },
    face
  )
}

export const placeTracingImage = (
  size: Size,
  places: {
    previous?: TracingBox | null
    outline?: Bounds | null
    reference?: Bounds | null
    face: Bounds
    usual?: Bounds | null
    sheet?: SheetPlace | null
  }
): TracingBox => {
  const { previous, outline, reference, face, usual, sheet } = places
  const last = previous && {
    xMin: previous.x,
    yMin: previous.y,
    xMax: previous.x + previous.width,
    yMax: previous.y + previous.height,
  }
  for (const place of [outline, last]) {
    if (isRoom(place) && isLike(size, place)) return fitInside(size, place)
  }
  if (isRoom(reference)) return fitInside(size, reference)

  const own = fitInside(size, isRoom(usual) ? usual : face)
  if (!sheet || sheet.scale >= FULL_SIZE) return own
  const box = placeAsOnSheet(size, sheet, face, own)
  // On a sheet of commas even the largest one is small.
  return longSide(box) > longSide(own) * 1.6 ? own : box
}

export const getFaceBounds = (
  advance: number,
  body: { top: number; bottom: number },
  baseline?: StructureBaseline | null
): Bounds => {
  const height = body.top - body.bottom
  const width = advance > 0 ? advance : height
  const bearing = (side: keyof StructureBaseline['sides'], length: number) => {
    const { framing, branching } = baseline?.sides[side] ?? {}
    return (framing ?? branching)?.mode ?? length * EMPTY_MARGIN
  }
  const face = {
    xMin: bearing('left', width),
    xMax: width - bearing('right', width),
    yMin: body.bottom + bearing('bottom', height),
    yMax: body.top - bearing('top', height),
  }
  return isRoom(face)
    ? face
    : { xMin: 0, xMax: width, yMin: body.bottom, yMax: body.top }
}

export const getCorners = ({ x, y, width, height }: TracingBox) => [
  { id: 'nw' as const, x, y: y + height },
  { id: 'ne' as const, x: x + width, y: y + height },
  { id: 'se' as const, x: x + width, y },
  { id: 'sw' as const, x, y },
]

// Keeps the proportions and the corner across.
export const scaleFromCorner = (
  box: TracingBox,
  corner: TracingCorner,
  pointer: { x: number; y: number }
): TracingBox => {
  const isLeft = corner === 'nw' || corner === 'sw'
  const isTop = corner === 'nw' || corner === 'ne'
  const fixedX = isLeft ? box.x + box.width : box.x
  const fixedY = isTop ? box.y : box.y + box.height
  const across = {
    x: isLeft ? -box.width : box.width,
    y: isTop ? box.height : -box.height,
  }
  const scale = Math.max(
    MIN_SIZE / Math.max(box.width, box.height),
    ((pointer.x - fixedX) * across.x + (pointer.y - fixedY) * across.y) /
      (across.x ** 2 + across.y ** 2)
  )
  const width = box.width * scale
  const height = box.height * scale
  return {
    x: isLeft ? fixedX - width : fixedX,
    y: isTop ? fixedY : fixedY - height,
    width,
    height,
  }
}
