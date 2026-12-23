import type { FontData, FontSource, GlyphLayerData } from '@/domain'
import {
  findMasterOfSameUfo,
  listSourcesWithKerning,
} from '@/font/layerSources'

type Sources = FontData['sources'] | null

const fileName = (path: string) =>
  path.replace(/^.*\//, '').replace(/\.ufo$/i, '')

// The master whose guides are in the fontinfo.plist of a UFO.
export const findMasterOfUfo = (sources: Sources, ufoId: string) => {
  const masters = listSourcesWithKerning(sources ?? undefined)
  return (
    masters.find((source) => (source.ufoId ?? source.id) === ufoId) ??
    masters.find((source) => source.openedUfoId === ufoId)
  )
}

// A UFO taken from a font with several masters lists them all, but does not say
// which one it is.
export const linkOpenedUfo = <T extends Record<string, FontSource>>(
  sources: T,
  ufo: { ufoId: string; relativePath: string; styleName?: unknown }
): T => {
  if (findMasterOfUfo(sources, ufo.ufoId)) return sources
  const masters = listSourcesWithKerning(sources)
  const names = [ufo.styleName, fileName(ufo.relativePath)].map((name) =>
    String(name ?? '').toLowerCase()
  )
  const master =
    names
      .map((name) =>
        masters.find((source) =>
          [source.name, source.id].some((own) => own.toLowerCase() === name)
        )
      )
      .find(Boolean) ?? masters[0]
  return master
    ? { ...sources, [master.id]: { ...master, openedUfoId: ufo.ufoId } }
    : sources
}

// The master whose guides show in a layer. A backup has those of its master,
// and a source that is only a layer of a UFO those of the UFO.
export const findGuidelineSource = (
  { sources }: Pick<FontData, 'sources'>,
  layer: Pick<GlyphLayerData, 'id' | 'associatedMasterId'> | null | undefined,
  sourceIdAtLocation: string | null
): FontSource | null => {
  if (!sources) return null
  const all = Object.values(sources)
  const masterId = layer?.associatedMasterId ?? layer?.id
  const source =
    sources[masterId ?? ''] ??
    sources[layer?.id ?? ''] ??
    all.find(({ openedUfoId }) => openedUfoId && openedUfoId === masterId) ??
    sources[sourceIdAtLocation ?? ''] ??
    all[0]
  return source ? (findMasterOfSameUfo(sources, source) ?? source) : null
}
