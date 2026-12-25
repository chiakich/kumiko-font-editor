import type { FontData, GlyphComponentRef, GlyphData, PathData } from '@/domain'
import { getGlyphLayer } from '@/domain/glyphLayer'
import {
  getStructureBodyBox,
  type StructureBodyBox,
} from '@/lib/qualityCheck/hanClassification'
import { mayMissShapes } from '@/lib/glyph/undrawnShapes'
import { getPrimaryGlyphUnicode } from '@/lib/glyph/glyphUnicode'

/**
 * 把 store 的 GlyphData（含 layer/archive 等主執行緒狀態）解析成
 * 一份純資料的字形快照。這是品質分析「脫離 store」的關鍵邊界：
 * 解析只在主執行緒做一次，之後的幾何/取樣/統計皆為純函數，
 * 可直接搬進 Web Worker，也容易單獨測試。
 */
export interface ResolvedGlyph {
  id: string
  name: string
  unicode: string | null
  unicodes: string[]
  advance: number
  paths: PathData[]
  componentRefs: GlyphComponentRef[]
  // Not all of it is known, so it tells nothing about the font.
  isPartial: boolean
}

export interface ResolvedFont {
  glyphs: Record<string, ResolvedGlyph>
  bodyBox: StructureBodyBox
}

export const resolveGlyph = (
  glyph: Parameters<typeof getGlyphLayer>[0] & {
    id: string
    name: string
    unicodes?: string[]
    activeLayerId?: string | null
  }
): ResolvedGlyph => {
  const layer = getGlyphLayer(glyph, glyph.activeLayerId)
  return {
    id: glyph.id,
    name: glyph.name,
    unicode: getPrimaryGlyphUnicode(glyph),
    unicodes: glyph.unicodes ?? [],
    advance: layer?.metrics.width ?? 0,
    paths: layer?.paths ?? [],
    componentRefs: layer?.componentRefs ?? [],
    isPartial: Boolean(layer && mayMissShapes(layer)),
  }
}

// Keeps an unchanged glyph's snapshot identical between calls.
const resolvedByGlyph = new WeakMap<GlyphData, ResolvedGlyph>()

const resolveGlyphOnce = (glyph: GlyphData) => {
  let resolved = resolvedByGlyph.get(glyph)
  if (!resolved) {
    resolved = resolveGlyph(glyph)
    resolvedByGlyph.set(glyph, resolved)
  }
  return resolved
}

export const resolveFontGlyphs = (
  fontData: FontData | null | undefined
): ResolvedFont => {
  const glyphs: Record<string, ResolvedGlyph> = {}
  if (fontData) {
    for (const glyph of Object.values(fontData.glyphs)) {
      if (!getGlyphLayer(glyph, glyph.activeLayerId)) {
        continue
      }
      glyphs[glyph.id] = resolveGlyphOnce(glyph)
    }
  }
  return { glyphs, bodyBox: getStructureBodyBox(fontData) }
}
