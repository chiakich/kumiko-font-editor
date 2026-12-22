import { DiscreteVariationModel } from '@/font/fontra-ported/discrete-variation-model'
import { locationsMatch, toDesignAxes } from '@/font/designspaceLocation'
import { listSourcesWithKerning } from '@/font/layerSources'
import {
  buildKerningGroupMaps,
  getMasterKerningPairs,
  orientedKerning,
  type KerningGroupMaps,
  type KerningOrientation,
  type OrientedKerningSource,
} from '@/lib/kerning/resolveKerning'
import type { FontData, KerningGroup, KerningPair } from '@/domain'
import type { GlyphSelector } from '@/lib/openTypeFeatures'

// Group references arrive as id, name, or '@name' depending on the import
// path; resolve them to the stable group id so the same pair matches across
// masters (mirrors kerningSelectorsEqual / synthesizeKerning).
const selectorKey = (selector: GlyphSelector, maps: KerningGroupMaps) =>
  selector.kind === 'glyph'
    ? `g:${selector.glyph}`
    : `c:${maps.groupByReference.get(selector.classId)?.id ?? selector.classId}`

const pairKey = (pair: KerningPair, maps: KerningGroupMaps) =>
  `${selectorKey(pair.left, maps)} ${selectorKey(pair.right, maps)}`

type KerningProject = Pick<FontData, 'axes' | 'sources' | 'kerningGroups'> &
  OrientedKerningSource

// What a master uses for a pair it does not list: the kerning of the groups.
const createValueReader = (pairs: KerningPair[], maps: KerningGroupMaps) => {
  const values = new Map<string, number>()
  for (const pair of pairs) {
    const key = pairKey(pair, maps)
    // First wins on duplicates, matching findKerningPairIndex.
    if (!values.has(key)) {
      values.set(key, pair.value)
    }
  }
  const listKeys = (
    selector: GlyphSelector,
    groupByGlyph: Map<string, KerningGroup>
  ) => {
    const key = selectorKey(selector, maps)
    const group =
      selector.kind === 'glyph' ? groupByGlyph.get(selector.glyph) : undefined
    return group ? [key, `c:${group.id}`] : [key]
  }
  return ({ left, right }: KerningPair) => {
    for (const leftKey of listKeys(left, maps.leftGroupByGlyph)) {
      for (const rightKey of listKeys(right, maps.rightGroupByGlyph)) {
        const value = values.get(`${leftKey} ${rightKey}`)
        if (value !== undefined) return value
      }
    }
    return 0
  }
}

// `a @R` hides `@L x` for these two glyphs, also in a master that only has the
// latter. They need a pair of their own there.
const addCrossingPairs = (
  templateByKey: Map<string, KerningPair>,
  pairsBySource: KerningPair[][],
  maps: KerningGroupMaps
) => {
  const keysBySource = pairsBySource.map(
    (pairs) => new Set(pairs.map((pair) => pairKey(pair, maps)))
  )
  const templates = [...templateByKey]
  const groupGlyphPairs = new Map<string, [string, GlyphSelector][]>()
  for (const [key, { left, right }] of templates) {
    if (left.kind !== 'class' || right.kind !== 'glyph') continue
    const group = selectorKey(left, maps)
    groupGlyphPairs.set(group, [
      ...(groupGlyphPairs.get(group) ?? []),
      [key, right],
    ])
  }
  for (const [key, { left, right }] of templates) {
    if (left.kind !== 'glyph' || right.kind !== 'class') continue
    const leftGroup = maps.leftGroupByGlyph.get(left.glyph)
    const sourcesWithout = keysBySource.filter((keys) => !keys.has(key))
    if (!leftGroup || sourcesWithout.length === 0) continue
    const rightGroup = maps.groupByReference.get(right.classId)
    for (const [otherKey, glyph] of groupGlyphPairs.get(`c:${leftGroup.id}`) ??
      []) {
      if (
        glyph.kind !== 'glyph' ||
        maps.rightGroupByGlyph.get(glyph.glyph) !== rightGroup ||
        !sourcesWithout.some((keys) => keys.has(otherKey))
      ) {
        continue
      }
      const pair = { left, right: glyph, value: 0 }
      const crossingKey = pairKey(pair, maps)
      if (!templateByKey.has(crossingKey)) templateByKey.set(crossingKey, pair)
    }
  }
}

// Every pair of any master, with the values for a location. Null when there is
// no kerning per master to interpolate.
export const createKerningInterpolation = (
  input: KerningProject,
  orientation: KerningOrientation = 'horizontal'
): ((location: Record<string, number>) => KerningPair[]) | null => {
  const fontData = { ...input, ...orientedKerning(input, orientation) }
  const axes = fontData.axes?.axes ?? []
  const sources = listSourcesWithKerning(fontData.sources)
  if (
    Object.keys(fontData.kerningPairsByMaster ?? {}).length === 0 ||
    axes.length === 0 ||
    sources.length === 0
  ) {
    return null
  }
  if (sources.length === 1) {
    const pairs = getMasterKerningPairs(fontData, sources[0].id)
    return () => pairs
  }

  const groupMaps = buildKerningGroupMaps(fontData.kerningGroups)
  const pairsBySource = sources.map((source) =>
    getMasterKerningPairs(fontData, source.id)
  )
  const templateByKey = new Map<string, KerningPair>()
  for (const pair of pairsBySource.flat()) {
    const key = pairKey(pair, groupMaps)
    if (!templateByKey.has(key)) {
      templateByKey.set(key, pair)
    }
  }
  addCrossingPairs(templateByKey, pairsBySource, groupMaps)
  const templates = [...templateByKey.values()]
  const valuesBySource = pairsBySource.map((pairs) =>
    templates.map(createValueReader(pairs, groupMaps))
  )
  const withValues = (values: number[]) =>
    templates.map((pair, index) => ({ ...pair, value: values[index] }))

  return (location) => {
    if (templates.length === 0) return []
    const exactIndex = sources.findIndex((source) =>
      locationsMatch(source.location, location, axes)
    )
    if (exactIndex >= 0) {
      return withValues(valuesBySource[exactIndex])
    }
    try {
      const model = new DiscreteVariationModel(
        sources.map((source) => source.location),
        toDesignAxes(axes)
      )
      const { subModel, subValues } = model.getSubModel(valuesBySource)
      const result = subModel.interpolateFromDeltas(
        location,
        subModel.getDeltas(subValues)
      )
      return withValues(result.instance as number[])
    } catch {
      // A degenerate designspace must not fail the whole export over kerning.
      return withValues(
        templates.map(createValueReader(fontData.kerningPairs ?? [], groupMaps))
      )
    }
  }
}

export const interpolateKerningPairsAtLocation = (
  input: KerningProject,
  location: Record<string, number>,
  orientation: KerningOrientation = 'horizontal'
): KerningPair[] =>
  createKerningInterpolation(input, orientation)?.(location) ??
  orientedKerning(input, orientation).kerningPairs ??
  []
