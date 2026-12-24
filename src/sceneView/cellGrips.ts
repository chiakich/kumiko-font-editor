import { getShownBearings } from '@/sceneView/cellBearings'
import type { CanvasController } from '@/sceneView/CanvasController'
import type { PositionedGlyph } from '@/sceneView/types'

export type CellSide = 'top' | 'bottom'

export const GRIP_WIDTH = 64
export const GRIP_HEIGHT = 24
const GAP = 8

export interface CellGrip {
  side: CellSide
  // The left end and the middle, glyph-local.
  x: number
  y: number
}

// Beside the cell, or as far to the right as the canvas goes.
export const listCellGrips = (
  { x, glyph, vertical }: PositionedGlyph,
  canvas: Pick<CanvasController, 'magnification' | 'getViewBox'>
): CellGrip[] => {
  if (!vertical) return []
  const unit = 1 / canvas.magnification
  const edge =
    (glyph.xAdvance + Math.max(vertical.unitsPerEm, glyph.xAdvance)) / 2
  const left = Math.min(
    edge + GAP * unit,
    canvas.getViewBox().xMax - x - (GRIP_WIDTH + GAP) * unit
  )
  return [
    { side: 'top', x: left, y: vertical.top },
    { side: 'bottom', x: left, y: vertical.top - vertical.height },
  ]
}

export const findCellGrip = (
  glyph: PositionedGlyph | undefined,
  canvas: Pick<CanvasController, 'magnification' | 'getViewBox'>,
  point: { x: number; y: number },
  // In pixels.
  reach = 0
): CellGrip | null => {
  if (!glyph?.vertical || !glyph.isEditing) return null
  const unit = 1 / canvas.magnification
  const grip = listCellGrips(glyph, canvas).find(
    ({ x, y }) =>
      point.x >= x - reach * unit &&
      point.x <= x + (GRIP_WIDTH + reach) * unit &&
      Math.abs(point.y - y) <= (GRIP_HEIGHT / 2 + reach) * unit
  )
  // An empty glyph has none to show.
  return grip && getShownBearings(glyph) ? grip : null
}
