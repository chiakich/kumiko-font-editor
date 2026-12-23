import type { GlyphData } from '@/domain'
import {
  hasDrawableGlyphContent,
  isKnownBlankGlyph,
} from '@/lib/glyph/glyphBlankness'
import type { GlyphNameInfo } from '@/lib/glyph/glyphNameInfo'
import { getGlyphUnicodes } from '@/lib/glyph/glyphUnicode'

export interface CharsetCoverageInput {
  id: string
  label: string
  group: string
  section: string
  glyphNames: string[]
}

export interface CharsetCoverage {
  packageId: string
  label: string
  group: string
  section: string
  total: number
  drawnCount: number
  emptyGlyphNames: string[]
  missingGlyphNames: string[]
  drawnRatio: number
}

const isGlyphDrawn = (glyph: GlyphData) =>
  hasDrawableGlyphContent(glyph) || isKnownBlankGlyph(glyph)

const getUnicodeKey = (unicode: string) => `U+${unicode.toUpperCase()}`

// Names differ by case (a, A), but uni4e00 and uni4E00 are the same character.
const getGlyphNameKeys = (glyphName: string) => {
  const match = /^(?:uni([0-9a-f]{4,6})|u([0-9a-f]{5,6}))(\..+)?$/i.exec(
    glyphName
  )
  return match
    ? [glyphName, getUnicodeKey(match[1] ?? match[2]!) + (match[3] ?? '')]
    : [glyphName]
}

export const getGlyphLookupKeys = (
  glyph: Pick<GlyphData, 'id' | 'name' | 'unicodes'>
) => [
  ...getGlyphNameKeys(glyph.id),
  ...getGlyphNameKeys(glyph.name),
  ...getGlyphUnicodes(glyph).map(getUnicodeKey),
]

export const buildGlyphLookupMap = (glyphMap: Record<string, GlyphData>) => {
  const lookup = new Map<string, GlyphData>()
  for (const glyph of Object.values(glyphMap)) {
    for (const key of getGlyphLookupKeys(glyph)) {
      if (!lookup.has(key)) {
        lookup.set(key, glyph)
      }
    }
  }
  return lookup
}

// Imported fonts may call A cid00034, so its code point counts too.
export const findGlyphByPackageName = (
  lookup: Map<string, GlyphData>,
  glyphName: string,
  nameInfo?: ReadonlyMap<string, GlyphNameInfo>
) => {
  const keys = getGlyphNameKeys(glyphName)
  const unicode = nameInfo?.get(glyphName)?.unicode
  if (unicode) {
    keys.push(getUnicodeKey(unicode))
  }
  for (const key of keys) {
    const glyph = lookup.get(key)
    if (glyph) {
      return glyph
    }
  }
  return null
}

export const computeCharsetCoverage = (
  charsetPackage: CharsetCoverageInput,
  lookup: Map<string, GlyphData>,
  nameInfo?: ReadonlyMap<string, GlyphNameInfo>
): CharsetCoverage => {
  const emptyGlyphNames: string[] = []
  const missingGlyphNames: string[] = []
  let drawnCount = 0

  for (const glyphName of charsetPackage.glyphNames) {
    const glyph = findGlyphByPackageName(lookup, glyphName, nameInfo)
    if (!glyph) {
      missingGlyphNames.push(glyphName)
    } else if (isGlyphDrawn(glyph)) {
      drawnCount += 1
    } else {
      emptyGlyphNames.push(glyphName)
    }
  }

  const total = charsetPackage.glyphNames.length
  return {
    packageId: charsetPackage.id,
    label: charsetPackage.label,
    group: charsetPackage.group,
    section: charsetPackage.section,
    total,
    drawnCount,
    emptyGlyphNames,
    missingGlyphNames,
    drawnRatio: total > 0 ? drawnCount / total : 1,
  }
}
