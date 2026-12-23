import type { FontData, FontSource } from '@/domain'
import { listSourcesWithKerning } from '@/font/layerSources'
import { getGlyphsMasterId } from '@/lib/fontFormats/glyphsDocument'
import { parseGlyphsGuides } from '@/lib/fontFormats/glyphsImport'
import { readUfoFontGuidelines } from '@/lib/fontFormats/ufoGuidelines'
import type { KumikoProjectSourceData } from '@/lib/project/kumikoProjectTypes'

type Raw = Record<string, unknown>

// Older projects have the guides of their masters only in what is left of the
// imported files.
export const readStoredGuidelines = (
  fontData: FontData,
  sourceData: KumikoProjectSourceData | null | undefined,
  projectMetadata: Raw | null | undefined
): FontData => {
  const ufos = sourceData?.ufo?.ufos ?? []
  const glyphsMasters = new Map(
    (Array.isArray(projectMetadata?.fontMasters)
      ? (projectMetadata.fontMasters as Raw[])
      : []
    ).map((raw, index) => [getGlyphsMasterId(raw, index), raw])
  )
  const read = (source: FontSource): Pick<FontSource, 'guidelines'> => {
    const ufo = ufos.find(({ ufoId }) => ufoId === (source.ufoId ?? source.id))
    if (ufo) return readUfoFontGuidelines(ufo.fontinfoExtra)
    const raw = glyphsMasters.get(source.id)
    const guidelines = raw ? parseGlyphsGuides(raw) : []
    return guidelines.length > 0 ? { guidelines } : {}
  }
  const found = listSourcesWithKerning(fontData.sources)
    .filter(({ guidelines }) => !guidelines)
    .map((source) => ({ ...source, ...read(source) }))
    .filter(({ guidelines }) => guidelines)
  return found.length === 0
    ? fontData
    : {
        ...fontData,
        sources: {
          ...fontData.sources,
          ...Object.fromEntries(found.map((source) => [source.id, source])),
        },
      }
}
