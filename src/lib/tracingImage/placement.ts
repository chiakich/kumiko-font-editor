import type { StructureBaseline } from '@/lib/qualityCheck/structureMetrics'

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
const isLikeOutline = (size: Size, outline: Bounds) => {
  const ratio =
    size.width /
    size.height /
    ((outline.xMax - outline.xMin) / (outline.yMax - outline.yMin))
  return Math.max(ratio, 1 / ratio) < SAME_SHAPE
}

export const placeTracingImage = (
  size: Size,
  places: {
    previous?: TracingBox | null
    outline?: Bounds | null
    reference?: Bounds | null
    face: Bounds
  }
): TracingBox => {
  const { previous, outline, reference, face } = places
  if (isRoom(outline) && isLikeOutline(size, outline)) {
    return fitInside(size, outline)
  }
  if (previous) {
    return fitInside(size, {
      xMin: previous.x,
      yMin: previous.y,
      xMax: previous.x + previous.width,
      yMax: previous.y + previous.height,
    })
  }
  return fitInside(size, isRoom(reference) ? reference : face)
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
