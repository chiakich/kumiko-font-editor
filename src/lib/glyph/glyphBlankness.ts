import type { GlyphData, GlyphLayerData } from '@/domain'
import { activeLayer } from '@/domain/glyphLayer'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import { isMasterLayer } from '@/lib/glyph/masterLayers'
import { getGlyphUnicodeChar } from '@/lib/glyph/glyphUnicode'
import { unicodeHexToCharacter } from '@/lib/project/unicode'

const knownBlankGlyphNames = new Set([
  'cr',
  'del',
  'emspace',
  'empty',
  'enspace',
  'figurespace',
  'hairspace',
  'space',
  'nbspace',
  'nonbreakingspace',
  'punctuationspace',
  'space-han',
  'thinspace',
  'ideographicspace',
  'zerowidthjoiner',
  'zerowidthnonjoiner',
  'zerowidthspace',
])

// Spaces, controls and what only tells the shaper something. Other format
// characters do show, like the Arabic number signs.
const BLANK =
  /(?![\u00ad\u1680])[\p{Z}\p{Cc}\p{Default_Ignorable_Code_Point}\u2800]/u

const isBlankName = (name: string) => {
  // Alternates are named after what they stand for: uni2002.vert
  const [base = ''] = name.trim().split('.')
  const unicode = /^u(?:ni)?([0-9A-F]{4,6})$/i.exec(base)?.[1]
  return (
    knownBlankGlyphNames.has(base.toLowerCase()) ||
    BLANK.test(unicodeHexToCharacter(unicode ?? null) ?? '')
  )
}

export const isKnownBlankGlyph = (
  glyph: Pick<GlyphData, 'id' | 'name' | 'production' | 'unicodes'>
) => {
  const character = getGlyphUnicodeChar(glyph)
  return character
    ? BLANK.test(character)
    : [glyph.id, glyph.name, glyph.production ?? ''].some(isBlankName)
}

// A backup of a glyph that was cleared does not make it drawn.
export const hasDrawableLayer = (
  layers: Record<
    string,
    Pick<GlyphLayerData, 'type'> & {
      paths: unknown[]
      componentRefs: unknown[]
    }
  >
) =>
  Object.values(layers).some(
    ({ type, paths, componentRefs }) =>
      type !== 'backup' && (paths.length > 0 || componentRefs.length > 0)
  )

// What a master that is missing begins with.
export const findLayerToCopy = (glyph: GlyphData) => {
  const active = activeLayer(glyph)
  return (
    [active, ...Object.values(glyph.layers ?? {})].find(
      (layer) => isMasterLayer(layer) && hasDrawableLayer({ layer })
    ) ?? active
  )
}

export const hasDrawableGlyphContent = (glyph: GlyphData) => {
  if (!isGlyphGeometryLoaded(glyph)) {
    if (glyph.hasDrawableContent !== undefined) {
      return glyph.hasDrawableContent
    }
    return true
  }

  return hasDrawableLayer(glyph.layers ?? {})
}

const placeholderGlyphNames = new Set(['.notdef', '.null', 'nonmarkingreturn'])

export const isMeantToBeDrawn = (glyph: GlyphData) =>
  !placeholderGlyphNames.has(glyph.name.toLowerCase()) &&
  !isKnownBlankGlyph(glyph)

export const isEmptyGlyphToEdit = (glyph: GlyphData) =>
  !hasDrawableGlyphContent(glyph) && isMeantToBeDrawn(glyph)
