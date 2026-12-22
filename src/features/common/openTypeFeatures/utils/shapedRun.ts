import type { ShapeTextResult } from '@/lib/openTypeFeatures'

type ShapedGlyphs = Pick<ShapeTextResult, 'glyphs'>

const describeGlyphs = ({ glyphs }: ShapedGlyphs) =>
  JSON.stringify(
    glyphs.map((glyph) => [
      glyph.glyphId,
      glyph.xAdvance,
      glyph.yAdvance,
      glyph.xOffset,
      glyph.yOffset,
    ])
  )

export const hasSameShape = (left: ShapedGlyphs, right: ShapedGlyphs) =>
  describeGlyphs(left) === describeGlyphs(right)
