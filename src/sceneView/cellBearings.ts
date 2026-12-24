import { getPathExtent, joinExtents, type YExtent } from '@/font/inkExtent'
import type { PositionedGlyph, VerticalCell } from '@/sceneView/types'

export interface CellBearings {
  top: number
  bottom: number
}

export const getCellBearings = (
  { top, height }: Pick<VerticalCell, 'top' | 'height'>,
  ink: YExtent | null
): CellBearings | null =>
  ink && {
    top: Math.round(top - ink.yMax),
    bottom: Math.round(ink.yMin - (top - height)),
  }

// Reads the outline on the canvas, which a drag changes before the font.
export const getShownBearings = (
  glyph: PositionedGlyph | undefined
): CellBearings | null =>
  glyph?.vertical
    ? getCellBearings(
        glyph.vertical,
        joinExtents([
          getPathExtent(glyph.glyph.path),
          glyph.vertical.componentsExtent,
        ])
      )
    : null
