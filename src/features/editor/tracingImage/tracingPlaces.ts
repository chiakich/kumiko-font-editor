import { getGlyphLayer } from '@/domain'
import { useTracingImageStore } from '@/features/editor/tracingImage/tracingImageStore'
import { getGlyphUnicodeChar } from '@/lib/glyph/glyphUnicode'
import { flattenResolvedGlyph } from '@/lib/qualityCheck/glyphInk'
import {
  getStructureBodyBox,
  isHanGlyph,
} from '@/lib/qualityCheck/hanClassification'
import { getPolygonsBounds } from '@/lib/qualityCheck/polygonGeometry'
import { resolveFontGlyphs } from '@/lib/qualityCheck/resolvedGlyph'
import type { StructureBaseline } from '@/lib/qualityCheck/structureMetrics'
import { getReferenceCharBounds } from '@/lib/referenceFont/referenceFontStore'
import { getFaceBounds } from '@/lib/tracingImage/placement'
import type { SheetPlace } from '@/lib/tracingImage/sheetPlace'
import { getUsualPlace } from '@/lib/tracingImage/usualPlace'
import { useStore } from '@/store'

// Boxes that a new picture can take, for the glyph that is shown.
export const findTracingPlaces = (
  baseline: StructureBaseline | null,
  sheet: SheetPlace | null
) => {
  const { fontData, referenceFontChar, referenceFontName, ...state } =
    useStore.getState()
  const { glyphId, record } = useTracingImageStore.getState()
  const glyph = glyphId ? fontData?.glyphs[glyphId] : undefined
  if (!fontData || !glyph) return null

  const unitsPerEm = fontData.unitsPerEm ?? 1000
  const advance = getGlyphLayer(glyph, null)?.metrics.width ?? unitsPerEm
  const { glyphs } = resolveFontGlyphs(fontData)
  const resolved = glyphs[glyph.id]
  const ownCharacter = getGlyphUnicodeChar(glyph)
  const character = referenceFontChar || ownCharacter
  const isHan = isHanGlyph(glyph)
  const face = getFaceBounds(
    advance,
    getStructureBodyBox(fontData),
    isHan ? baseline : null
  )
  const usual = ownCharacter
    ? getUsualPlace(ownCharacter, { isHan, face, advance, unitsPerEm })
    : null
  return {
    previous: record?.box,
    outline: resolved
      ? getPolygonsBounds(flattenResolvedGlyph(resolved, glyphs))
      : null,
    reference:
      state.referenceFontVisible && referenceFontName && character
        ? getReferenceCharBounds(character, unitsPerEm, advance)
        : null,
    face,
    usual,
    // Letters have no cell to fill.
    sheet: isHan || !usual ? sheet : null,
  }
}
