import { getPrimaryGlyphUnicode } from '@/lib/glyph/glyphUnicode'
import {
  unicodeHexToCharacter,
  unicodeHexToCodePoint,
} from '@/lib/project/unicode'

/**
 * 漢字判定與字身框（body box）推導。這些是品質檢查各模組共用的
 * 基礎判定，與「邊界筆畫」「離群偵測」等具體分析無關，故獨立成檔。
 */

export interface UnicodeBearer {
  unicodes?: string[]
}

export interface BodyBoxSource {
  unitsPerEm?: number
  lineMetricsHorizontalLayout?: {
    ascender?: { value: number }
    descender?: { value: number }
  } | null
}

export interface StructureBodyBox {
  top: number
  bottom: number
  unitsPerEm: number
}

const HAN_RANGES: Array<[number, number]> = [
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff],
  [0xf900, 0xfaff],
  [0x20000, 0x3134f],
]

export const DEFAULT_UNITS_PER_EM = 1000
/** CJK 慣用字身框：UPM 1000 時約為 [-120, 880] */
const DEFAULT_ASCENDER_RATIO = 0.88

export const isHanCodePoint = (codePoint: number) =>
  HAN_RANGES.some(([start, end]) => codePoint >= start && codePoint <= end)

// Side forms sit off-center by nature and never stand alone in text.
const PART_FORMS = new Set(
  '丨丶丿乀乁乚乛亅亠亻冂冖冚冫凵刂勹匚匸卝卩厶囗夂夊宀巛巜廴廾彐彑彡彳忄扌攴攵氵氺灬爫牜犭疒癶礻禸罒罓艹虍衤襾覀訁讠糹纟釒钅阝飠饣髟龴丷㣺㔾龹'
)

export const isPartFormCharacter = (character: string) =>
  PART_FORMS.has(character)

export const getGlyphCodePoint = (glyph: UnicodeBearer) => {
  const primaryUnicode = getPrimaryGlyphUnicode(glyph)
  if (!primaryUnicode) {
    return null
  }
  return unicodeHexToCodePoint(primaryUnicode)
}

export const isHanGlyph = (glyph: UnicodeBearer) => {
  const codePoint = getGlyphCodePoint(glyph)
  return codePoint !== null && isHanCodePoint(codePoint)
}

/** 取得字符顯示用文字；無碼位時回傳 fallback（通常是 glyph name） */
export const getGlyphCharacter = (
  glyph: UnicodeBearer & { name?: string },
  fallback?: string
) => {
  return (
    unicodeHexToCharacter(getPrimaryGlyphUnicode(glyph)) ??
    fallback ??
    glyph.name ??
    ''
  )
}

export const getStructureBodyBox = (
  source: BodyBoxSource | null | undefined
): StructureBodyBox => {
  const unitsPerEm = source?.unitsPerEm ?? DEFAULT_UNITS_PER_EM
  const ascender = source?.lineMetricsHorizontalLayout?.ascender?.value
  const descender = source?.lineMetricsHorizontalLayout?.descender?.value
  const top =
    typeof ascender === 'number' && Number.isFinite(ascender) && ascender > 0
      ? ascender
      : Math.round(unitsPerEm * DEFAULT_ASCENDER_RATIO)
  const bottom =
    typeof descender === 'number' &&
    Number.isFinite(descender) &&
    descender <= 0
      ? descender
      : top - unitsPerEm
  return { top, bottom, unitsPerEm }
}
