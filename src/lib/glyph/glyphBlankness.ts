import type { GlyphData, GlyphLayerData } from '@/domain'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import { getPrimaryGlyphUnicode } from '@/lib/glyph/glyphUnicode'

const knownBlankGlyphNames = new Set([
  'cr',
  'del',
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
  'zerowidthspace',
])

const knownBlankUnicodes = new Set([
  '000D',
  '0020',
  '007F',
  '00A0',
  '2002',
  '2007',
  '2008',
  '2009',
  '200A',
  '200B',
  '200D',
  '3000',
])

export const isKnownBlankGlyph = (
  glyph: Pick<GlyphData, 'id' | 'name' | 'production' | 'unicodes'>
) => {
  const names = [glyph.id, glyph.name, glyph.production ?? '']
  if (
    names.some((name) => knownBlankGlyphNames.has(name.trim().toLowerCase()))
  ) {
    return true
  }

  const primaryUnicode = getPrimaryGlyphUnicode(glyph)
  return primaryUnicode ? knownBlankUnicodes.has(primaryUnicode) : false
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
