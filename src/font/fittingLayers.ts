import type { FontData, GlyphData, GlyphLayerData } from '@/domain'
import {
  getOrderedGlyphLayers,
  locationsMatch,
} from '@/font/designspaceLocation'

type Designspace = Pick<FontData, 'axes' | 'sources'>

const getLayerLocation = (
  { sources }: Designspace,
  layer: GlyphLayerData
): Record<string, number> | null => {
  if (layer.type === 'backup') return null
  if (layer.type === 'brace') return layer.braceLocation ?? null
  return sources?.[layer.associatedMasterId ?? layer.id]?.location ?? null
}

// Layers that share outlines with this one between masters. Roman and italic
// need not match, so only those of one place on the discrete axes count.
const listLayersTogether = (
  font: Designspace,
  glyph: GlyphData,
  layer: GlyphLayerData
): GlyphLayerData[] => {
  const axes = font.axes?.axes ?? []
  const here = getLayerLocation(font, layer)
  if (!here || axes.every((axis) => axis.values?.length)) return []
  const discreteAxes = axes.filter((axis) => axis.values?.length)
  return getOrderedGlyphLayers(glyph).filter((other) => {
    const there = getLayerLocation(font, other)
    return there && locationsMatch(here, there, discreteAxes)
  })
}

// One without outlines is still to be drawn.
export const listOtherMasters = (
  font: Designspace,
  glyph: GlyphData,
  layer: GlyphLayerData
) =>
  listLayersTogether(font, glyph, layer).filter(
    (other) => other.id !== layer.id && other.paths.length > 0
  )

// The layers that should fit each other, with the default master first.
export const listMastersTogether = (
  font: Designspace,
  glyph: GlyphData,
  shown: GlyphLayerData
): GlyphLayerData[] => {
  const axes = font.axes?.axes ?? []
  const master =
    shown.type === 'backup'
      ? glyph.layers?.[shown.associatedMasterId ?? '']
      : shown
  if (!master) return []
  const layers = listLayersTogether(font, glyph, master).filter(
    ({ type }) => type !== 'bracket'
  )
  const isDefault = (layer: GlyphLayerData) =>
    layer.type !== 'brace' &&
    locationsMatch(
      getLayerLocation(font, layer)!,
      {},
      axes.filter((axis) => !axis.values?.length)
    )
  const base = layers.find(isDefault) ?? layers[0]
  return base ? [base, ...layers.filter((layer) => layer !== base)] : []
}

// The masters that fonts between them are made from together with this one,
// whether or not a glyph has a layer for them.
export const listSourcesTogether = (font: Designspace, sourceId: string) => {
  const axes = font.axes?.axes ?? []
  const here = font.sources?.[sourceId]?.location
  if (!here || axes.every((axis) => axis.values?.length)) return []
  const discreteAxes = axes.filter((axis) => axis.values?.length)
  return Object.values(font.sources ?? {}).filter(
    ({ id, location }) =>
      id !== sourceId && locationsMatch(here, location, discreteAxes)
  )
}
