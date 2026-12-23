import type { GlyphData } from '@/domain'
import {
  getGlyphComponentGlyphIds,
  isGlyphGeometryLoaded,
} from '@/domain/glyphGeometryState'

export const OVERVIEW_GEOMETRY_PRELOAD_MARGIN = 48
export const OVERVIEW_MAX_RESIDENT_GLYPH_GEOMETRY = 480
const OVERVIEW_GEOMETRY_CLOSURE_MAX_DEPTH = 8
const OVERVIEW_RANGE_STEP = 24

// Loading in steps, not for every row that scrolls into view.
export const snapOverviewRange = (range: {
  startIndex: number
  endIndex: number
}) => ({
  startIndex:
    Math.floor(range.startIndex / OVERVIEW_RANGE_STEP) * OVERVIEW_RANGE_STEP,
  endIndex:
    Math.ceil((range.endIndex + 1) / OVERVIEW_RANGE_STEP) *
      OVERVIEW_RANGE_STEP -
    1,
})

export const collectOverviewGeometryGlyphIds = (
  glyphs: GlyphData[],
  range: { startIndex: number; endIndex: number },
  margin = OVERVIEW_GEOMETRY_PRELOAD_MARGIN
) => {
  if (glyphs.length === 0 || range.endIndex < range.startIndex) {
    return []
  }

  const startIndex = Math.max(0, range.startIndex - margin)
  const endIndex = Math.min(glyphs.length - 1, range.endIndex + margin)
  return glyphs.slice(startIndex, endIndex + 1).map((glyph) => glyph.id)
}

export const collectOverviewGeometryClosure = (
  glyphIds: string[],
  getGlyph: (glyphId: string) => GlyphData | undefined,
  maxDepth = OVERVIEW_GEOMETRY_CLOSURE_MAX_DEPTH
) => {
  const closure = new Set<string>()

  const visit = (glyphId: string, depth: number) => {
    const glyph = getGlyph(glyphId)
    if (!glyph || depth > maxDepth || closure.has(glyphId)) {
      return
    }
    closure.add(glyphId)

    for (const componentGlyphId of getGlyphComponentGlyphIds(glyph)) {
      visit(componentGlyphId, depth + 1)
    }
  }

  for (const glyphId of glyphIds) {
    visit(glyphId, 0)
  }

  return [...closure]
}

export const collectUnloadedOverviewGeometryGlyphIds = (
  glyphIds: string[],
  glyphMap: Record<string, GlyphData>
) =>
  collectOverviewGeometryClosure(glyphIds, (id) => glyphMap[id]).filter(
    (glyphId) => !isGlyphGeometryLoaded(glyphMap[glyphId])
  )
