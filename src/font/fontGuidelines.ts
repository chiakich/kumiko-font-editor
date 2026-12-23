import type { FontData, FontSource, GlyphLayerData } from '@/domain'
import { findMasterOfSameUfo } from '@/font/layerSources'

// The master whose guides show in a layer. A backup has those of its master,
// and a source that is only a layer of a UFO those of the UFO.
export const findGuidelineSource = (
  { sources }: Pick<FontData, 'sources'>,
  layer: Pick<GlyphLayerData, 'id' | 'associatedMasterId'> | null | undefined,
  sourceIdAtLocation: string | null
): FontSource | null => {
  if (!sources) return null
  const source =
    sources[layer?.associatedMasterId ?? ''] ??
    sources[layer?.id ?? ''] ??
    sources[sourceIdAtLocation ?? ''] ??
    Object.values(sources)[0]
  return source ? (findMasterOfSameUfo(sources, source) ?? source) : null
}
