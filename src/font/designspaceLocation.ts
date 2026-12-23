import type { FontAxis, FontData, GlyphData, GlyphLayerData } from '@/domain'
import { getGlyphLayer } from '@/domain/glyphLayer'
import {
  mapAxesFromUserSpaceToSourceSpace,
  mapBackward,
} from '@/font/fontra-ported/var-model'

// Axes are in units for the user, all locations in those of the design.
export const toDesignAxes = (axes: FontAxis[]): FontAxis[] =>
  axes.some(({ mapping }) => mapping?.length)
    ? (mapAxesFromUserSpaceToSourceSpace(axes) as FontAxis[]).map((axis) => {
        const ends = axis.values?.length
          ? axis.values
          : [axis.minValue, axis.maxValue]
        // A map may run backwards.
        return {
          ...axis,
          minValue: Math.min(...ends),
          maxValue: Math.max(...ends),
        }
      })
    : axes

// fontTools wants an entry in the map for the ends and the default of an axis.
export const withMapEnds = (axis: FontAxis): FontAxis => {
  if (!axis.mapping?.length || axis.values?.length) return axis
  const designAxis = mapAxesFromUserSpaceToSourceSpace([axis])[0]
  const mapping = new Map([
    ...(['minValue', 'defaultValue', 'maxValue'] as const).map(
      (key): [number, number] => [axis[key], designAxis[key]]
    ),
    ...axis.mapping,
  ])
  return { ...axis, mapping: [...mapping].sort(([a], [b]) => a - b) }
}

export const getDefaultLocation = (axes: FontAxis[]): Record<string, number> =>
  Object.fromEntries(
    toDesignAxes(axes).map(({ name, defaultValue }) => [name, defaultValue])
  )

export const toUserValue = (axis: FontAxis, value: number): number =>
  !axis.mapping?.length
    ? value
    : Math.round(mapBackward({ [axis.name]: value }, [axis])[axis.name] * 1e4) /
      1e4

const axisValue = (location: Record<string, number>, axis: FontAxis) =>
  location[axis.name] ?? toDesignAxes([axis])[0].defaultValue

export const locationsMatch = (
  a: Record<string, number>,
  b: Record<string, number>,
  axes: FontAxis[],
  tolerance = 1e-6
) =>
  axes.every(
    (axis) => Math.abs(axisValue(a, axis) - axisValue(b, axis)) <= tolerance
  )

// The same for every way to write a location, with axes left out or not.
export const locationKey = (
  location: Record<string, number>,
  axes: FontAxis[]
) => axes.map((axis) => `${axis.name}:${axisValue(location, axis)}`).join('|')

export const findSourceIdAtLocation = (
  fontData: Pick<FontData, 'axes' | 'sources'> | null | undefined,
  location: Record<string, number>,
  preferredId?: string | null
): string | null => {
  const axes = fontData?.axes?.axes ?? []
  const sources = Object.values(fontData?.sources ?? {})
  if (axes.length === 0 || sources.length === 0) {
    return null
  }
  const here = sources.filter((source) =>
    locationsMatch(source.location, location, axes)
  )
  return (here.find(({ id }) => id === preferredId) ?? here[0])?.id ?? null
}

export const getGlyphMasterLayerForSource = (
  glyph: GlyphData | null | undefined,
  sourceId: string | null | undefined
) => {
  if (!glyph || !sourceId) {
    return null
  }
  return (
    Object.values(glyph.layers ?? {}).find(
      (layer) =>
        (layer.type ?? 'master') === 'master' &&
        (layer.associatedMasterId === sourceId || layer.id === sourceId)
    ) ?? null
  )
}

export const getOrderedGlyphLayers = (glyph: GlyphData) => {
  const layers = glyph.layers ?? {}
  const seen = new Set<string>()
  const ordered: GlyphLayerData[] = []
  for (const layerId of glyph.layerOrder ?? []) {
    const layer = layers[layerId]
    if (layer) {
      seen.add(layerId)
      ordered.push(layer)
    }
  }
  for (const [layerId, layer] of Object.entries(layers)) {
    if (!seen.has(layerId)) {
      ordered.push(layer)
    }
  }
  return ordered
}

export const listMasterIdsWithLayers = (glyphs: Iterable<GlyphData>) => {
  const ids = new Set<string>()
  for (const glyph of glyphs) {
    glyph.layerOrder?.forEach((id) => ids.add(id))
    for (const layer of Object.values(glyph.layers ?? {})) {
      ids.add(layer.associatedMasterId ?? layer.id)
    }
  }
  return ids
}

// null when the first master layer of each glyph is the best answer.
export const getDefaultMasterId = (
  fontData: Pick<FontData, 'axes' | 'kerningPairsByMaster' | 'sources'>,
  glyphs: Iterable<GlyphData>
): string | null => {
  const sources = Object.values(fontData.sources ?? {})
  const layerIds = listMasterIdsWithLayers(glyphs)
  // The first master of a font that began without sources is in this layer, and
  // no source names it. Font Settings may add a "default" one without layers.
  const hasUnnamedMaster =
    layerIds.has('public.default') && !fontData.sources?.['public.default']
  if (
    sources.length === 0 ||
    hasUnnamedMaster ||
    sources.some((source) => !layerIds.has(source.id))
  ) {
    return null
  }
  // Only the default master has no kerning entry of its own.
  const unlisted = sources.filter(
    (source) => !fontData.kerningPairsByMaster?.[source.id]
  )
  const candidates = unlisted.length > 0 ? unlisted : sources
  const axes = fontData.axes?.axes ?? []
  const atDefault = candidates.find((source) =>
    locationsMatch(source.location, {}, axes)
  )
  return (atDefault ?? candidates[0]!).id
}

// activeLayerId is only where each glyph was last left, so it cannot say which
// layer belongs to a whole font.
export const withFirstMasterLayer = (
  glyph: GlyphData,
  masterIds: Array<string | null | undefined>
): GlyphData => {
  const ordered = getOrderedGlyphLayers(glyph)
  const layer =
    masterIds
      .map((masterId) => getGlyphMasterLayerForSource(glyph, masterId))
      .find(Boolean) ??
    ordered.find((candidate) => (candidate.type ?? 'master') === 'master') ??
    ordered[0]
  if (!layer || layer.id === glyph.activeLayerId) {
    return glyph
  }
  return { ...glyph, activeLayerId: layer.id }
}

export const bracketLayerApplies = (
  layer: GlyphLayerData,
  location: Record<string, number>
) => {
  const rules = layer.bracketAxisRules
  if (!rules || Object.keys(rules).length === 0) {
    return false
  }

  return Object.entries(rules).every(([axisName, rule]) => {
    const value = location[axisName]
    if (value === undefined) {
      return false
    }
    return (
      (rule.min === undefined || value >= rule.min) &&
      (rule.max === undefined || value <= rule.max)
    )
  })
}

export const getActiveBracketLayerForSource = (
  glyph: GlyphData | null | undefined,
  sourceId: string | null | undefined,
  location: Record<string, number>
): GlyphLayerData | null => {
  if (!glyph || !sourceId) {
    return null
  }
  return (
    getOrderedGlyphLayers(glyph)
      .filter(
        (layer) =>
          layer.type === 'bracket' &&
          layer.associatedMasterId === sourceId &&
          bracketLayerApplies(layer, location)
      )
      .at(-1) ?? null
  )
}

export const isInterpolatedGlyphLocation = (
  fontData: FontData | null | undefined,
  glyph: GlyphData | null | undefined,
  location: Record<string, number>
) => {
  const axes = fontData?.axes?.axes ?? []
  const sources = Object.values(fontData?.sources ?? {})
  if (axes.length === 0 || sources.length <= 1) {
    return false
  }

  const sourceId = findSourceIdAtLocation(fontData, location)
  if (!sourceId) {
    return true
  }

  if (getActiveBracketLayerForSource(glyph, sourceId, location)) {
    return true
  }

  return glyph ? !getGlyphMasterLayerForSource(glyph, sourceId) : false
}

// A backup is shown in place of the master at the edit location.
export const getShownLayer = (
  glyph: GlyphData | null | undefined,
  selectedLayerId: string | null,
  sourceId: string | null
): GlyphLayerData | null => {
  const selected = glyph?.layers?.[selectedLayerId ?? '']
  if (!sourceId || (selected && (selected.type ?? 'master') !== 'master')) {
    return selected ?? getGlyphLayer(glyph ?? undefined, null)
  }
  return getGlyphMasterLayerForSource(glyph, sourceId)
}

// Changes to many glyphs go to a master, also where the font has just one and
// the glyph was left at a backup.
export const getBatchLayer = (
  glyph: GlyphData | null | undefined,
  sourceId: string | null
): GlyphLayerData | null => {
  const layer = getShownLayer(glyph, null, sourceId)
  if (!glyph || !layer || (layer.type ?? 'master') === 'master') {
    return layer
  }
  return (
    getGlyphMasterLayerForSource(glyph, layer.associatedMasterId) ??
    getOrderedGlyphLayers(glyph).find(
      ({ type }) => (type ?? 'master') === 'master'
    ) ??
    layer
  )
}

export const isInterpolatedEditLocation = (
  fontData: FontData | null | undefined,
  location: Record<string, number>
) => {
  const axes = fontData?.axes?.axes ?? []
  const sources = Object.values(fontData?.sources ?? {})
  if (axes.length === 0 || sources.length <= 1) {
    return false
  }
  return !findSourceIdAtLocation(fontData, location)
}
