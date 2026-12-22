import type { FontData, FontSource, GlyphData, KerningPair } from '@/domain'
import { defaultFontSource } from '@/lib/fontFormats/fontInfoSettings'

type MasterRecords = Pick<
  FontData,
  | 'sources'
  | 'kerningPairs'
  | 'kerningPairsByMaster'
  | 'verticalKerningPairs'
  | 'verticalKerningPairsByMaster'
  | 'lineMetricsHorizontalLayout'
>

type GlyphLayers = Pick<GlyphData, 'layerOrder'>

const UNNAMED_LAYER_ID = 'public.default'

// Font Settings used to show the first master of such a font under this id, and
// saved it with the others, though no layer has it.
const OLD_FIRST_SOURCE_ID = 'default'
const ADDED_SOURCE_PREFIX = 'source-'

const findFirstLayerId = (glyphs: Iterable<GlyphLayers>) => {
  const counts = new Map<string, number>()
  for (const { layerOrder } of glyphs) {
    const id = layerOrder?.[0]
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  let best = UNNAMED_LAYER_ID
  for (const [id, count] of counts) {
    if (count > (counts.get(best) ?? 0)) best = id
  }
  return best
}

const makeFirstSource = (
  fontData: MasterRecords,
  glyphs: Iterable<GlyphLayers>
): FontSource =>
  defaultFontSource(findFirstLayerId(glyphs), 'Regular', {
    lineMetricsHorizontalLayout: fontData.lineMetricsHorizontalLayout,
  })

const pairKey = ({ left, right }: KerningPair) => JSON.stringify([left, right])

const mergePairs = (
  shared: KerningPair[] | undefined,
  own: KerningPair[] | undefined
) => {
  if (!own?.length) return shared
  const ownKeys = new Set(own.map(pairKey))
  return [
    ...(shared ?? []).filter((pair) => !ownKeys.has(pairKey(pair))),
    ...own,
  ]
}

const omit = <T>(record: Record<string, T> | undefined, id: string) =>
  record &&
  Object.fromEntries(Object.entries(record).filter(([key]) => key !== id))

// Gives the first master the id of the layer its outlines are in. Returns null
// when there is nothing to repair.
export const repairFirstMaster = (
  fontData: MasterRecords,
  glyphs: Iterable<GlyphLayers>
): MasterRecords | null => {
  const sources = fontData.sources ?? {}
  const sourceIds = Object.keys(sources)
  const old = sources[OLD_FIRST_SOURCE_ID]
  if (
    !old &&
    (sourceIds.length === 0 ||
      !sourceIds.every((id) => id.startsWith(ADDED_SOURCE_PREFIX)))
  ) {
    return null
  }
  const layerId = findFirstLayerId(glyphs)
  if (sources[layerId]) {
    return null
  }
  const first: FontSource = old
    ? { ...old, id: layerId, ufoId: old.ufoId ?? OLD_FIRST_SOURCE_ID }
    : makeFirstSource(fontData, glyphs)
  const otherIds = sourceIds.filter((id) => id !== OLD_FIRST_SOURCE_ID)
  // Masters added before the first one had an id shared its kerning.
  const withOwnPairs = (
    byMaster: Record<string, KerningPair[]> | undefined,
    shared: KerningPair[] | undefined
  ) =>
    otherIds.length === 0
      ? omit(byMaster, OLD_FIRST_SOURCE_ID)
      : {
          ...Object.fromEntries(otherIds.map((id) => [id, shared ?? []])),
          ...omit(byMaster, OLD_FIRST_SOURCE_ID),
        }
  return {
    sources: {
      [layerId]: first,
      ...Object.fromEntries(otherIds.map((id) => [id, sources[id]])),
    },
    kerningPairs: mergePairs(
      fontData.kerningPairs,
      fontData.kerningPairsByMaster?.[OLD_FIRST_SOURCE_ID]
    ),
    kerningPairsByMaster: withOwnPairs(
      fontData.kerningPairsByMaster,
      fontData.kerningPairs
    ),
    verticalKerningPairs: mergePairs(
      fontData.verticalKerningPairs,
      fontData.verticalKerningPairsByMaster?.[OLD_FIRST_SOURCE_ID]
    ),
    verticalKerningPairsByMaster: withOwnPairs(
      fontData.verticalKerningPairsByMaster,
      fontData.verticalKerningPairs
    ),
  }
}

export const nameFirstMaster = (
  fontData: MasterRecords,
  glyphs: Iterable<GlyphLayers>
): MasterRecords => {
  if (Object.keys(fontData.sources ?? {}).length > 0) {
    return repairFirstMaster(fontData, glyphs) ?? {}
  }
  const source = makeFirstSource(fontData, glyphs)
  return { sources: { [source.id]: source } }
}
