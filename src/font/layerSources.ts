import type { FontData, FontSource, GlyphData } from '@/domain'
import { getDefaultLocation, locationsMatch } from '@/font/designspaceLocation'

type Sources = FontData['sources']
type SourceProject = Pick<FontData, 'axes' | 'sources'>

// Import names a designspace source that is a layer of a UFO like this.
const isNamedAfterLayer = ({ id }: FontSource) =>
  / · (?!public\.default(?: \(\d+\))?$)/.test(id)

export const findMasterOfSameUfo = (sources: Sources, source: FontSource) =>
  source.ufoId && isNamedAfterLayer(source)
    ? Object.values(sources ?? {}).find(
        (item) => item.ufoId === source.ufoId && !isNamedAfterLayer(item)
      )
    : undefined

// A layer has outlines only: the UFO's kerning belongs to its master.
export const listSourcesWithKerning = (sources: Sources): FontSource[] =>
  Object.values(sources ?? {}).filter(
    (source) => !findMasterOfSameUfo(sources, source)
  )

export interface IntermediateSource {
  source: FontSource
  master: FontSource
}

// Some fonts keep whole masters as layers. Those reach further than the others,
// or are what the others vary from.
export const listIntermediateSources = ({
  axes,
  sources,
}: SourceProject): IntermediateSource[] => {
  const axisList = axes?.axes ?? []
  const defaults = getDefaultLocation(axisList)
  const masters = listSourcesWithKerning(sources)
  const isAtDefault = ({ location }: FontSource) =>
    locationsMatch(location, {}, axisList)
  const isBetweenMasters = ({ location }: FontSource) =>
    Object.keys(defaults).every((axis) => {
      const values = masters.map(
        (item) => item.location[axis] ?? defaults[axis]
      )
      const value = location[axis] ?? defaults[axis]
      return value >= Math.min(...values) && value <= Math.max(...values)
    })
  return Object.values(sources ?? {}).flatMap((source) => {
    const master = findMasterOfSameUfo(sources, source)
    return master && !isAtDefault(source) && isBetweenMasters(source)
      ? [{ source, master }]
      : []
  })
}

export const withoutSources = <T extends SourceProject>(
  fontData: T,
  removed: FontSource[]
): T => {
  const ids = new Set(removed.map(({ id }) => id))
  return ids.size === 0
    ? fontData
    : {
        ...fontData,
        sources: Object.fromEntries(
          Object.entries(fontData.sources!).filter(([id]) => !ids.has(id))
        ),
      }
}

// Few glyphs have a layer there, so it is no master for the others.
export const toIntermediateLayers = (
  glyph: GlyphData,
  intermediates: IntermediateSource[]
): GlyphData => {
  const layers = { ...glyph.layers }
  let isChanged = false
  for (const { source, master } of intermediates) {
    const layer = layers[source.id]
    if (!layer || (layer.type ?? 'master') !== 'master') continue
    isChanged = true
    layers[source.id] = {
      ...layer,
      type: 'brace',
      associatedMasterId: master.id,
      braceLocation: source.location,
    }
  }
  return isChanged ? { ...glyph, layers } : glyph
}
