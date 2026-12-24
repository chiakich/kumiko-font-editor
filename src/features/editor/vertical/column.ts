import type { FontData, GlyphLayerData } from '@/domain'
import { getCell, getUnitsPerEm } from '@/features/editor/vertical/cell'
import { getDefaultVerticalOrigin } from '@/lib/fontFormats/verticalMetrics'
import { findVerticalAlternate } from '@/lib/openTypeFeatures/verticalAlternates'
import type { PositionedGlyph, VerticalCell } from '@/sceneView/types'

type Point = { x: number; y: number }

// The glyph being edited is always the one that was opened.
export const listColumnRuns = (
  fontData: FontData,
  glyphIds: string[],
  editedIndex: number | null
) =>
  glyphIds.map((glyphId, index) => {
    const setGlyphId = findVerticalAlternate(fontData, glyphId) ?? glyphId
    return {
      glyphId: index === editedIndex ? glyphId : setGlyphId,
      // Fonts kern what they set, also where another form is being edited.
      kernedGlyphId: setGlyphId,
      sourceGlyphIds: [glyphId],
      sourceStartIndex: index,
      sourceLength: 1,
    }
  })

// Sets glyphs one below the other, each in the middle of the column.
export class ColumnPen {
  private y: number
  private readonly fontData: FontData
  private readonly unitsPerEm: number

  constructor(fontData: FontData) {
    this.fontData = fontData
    this.unitsPerEm = getUnitsPerEm(fontData)
    // A first glyph at the usual height stays where a line would set it.
    this.y = getDefaultVerticalOrigin(
      fontData.lineMetricsHorizontalLayout,
      this.unitsPerEm
    )
  }

  place(
    layer: GlyphLayerData,
    kerningWithPrevious: number
  ): Point & { vertical: VerticalCell } {
    const cell = getCell(this.fontData, layer)
    this.y -= kerningWithPrevious
    const y = this.y - cell.top
    this.y -= cell.height
    return {
      x: Math.round((this.unitsPerEm - layer.metrics.width) / 2),
      y,
      vertical: { ...cell, unitsPerEm: this.unitsPerEm, kerningWithPrevious },
    }
  }
}

// Its box on the canvas, as wide as the column even around a narrow glyph.
export const getCellBox = ({ x, y, glyph, vertical }: PositionedGlyph) => {
  const { top, height, unitsPerEm } = vertical!
  const middle = x + glyph.xAdvance / 2
  const half = Math.max(unitsPerEm, glyph.xAdvance) / 2
  return {
    xMin: middle - half,
    xMax: middle + half,
    yMin: y + top - height,
    yMax: y + top,
  }
}

export const getColumnFrameAtPoint = (
  point: Point,
  positionedGlyphs: PositionedGlyph[]
) => {
  for (const [index, glyph] of positionedGlyphs.entries()) {
    const box = getCellBox(glyph)
    if (
      point.x >= box.xMin &&
      point.x <= box.xMax &&
      point.y >= box.yMin &&
      point.y <= box.yMax
    ) {
      const start = glyph.sourceStartIndex ?? index
      return {
        glyphId: glyph.glyphId ?? null,
        glyphIndex: start,
        glyphCursorEndIndex: start + 1,
        ...box,
      }
    }
  }
  return null
}

// Where the text cursor stands: above the glyph it is before.
export const getColumnCursorY = (
  positionedGlyphs: PositionedGlyph[],
  cursorIndex: number
) => {
  const next = positionedGlyphs.find(
    ({ sourceStartIndex }) => sourceStartIndex === cursorIndex
  )
  if (next) return getCellBox(next).yMax
  const last = positionedGlyphs.at(-1)
  return last ? getCellBox(last).yMin : null
}
