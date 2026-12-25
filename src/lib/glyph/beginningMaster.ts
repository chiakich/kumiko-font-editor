import type { FontData, GlyphData, GlyphLayerData, PathData } from '@/domain'
import {
  getDefaultLocation,
  getGlyphMasterLayerForSource,
} from '@/font/designspaceLocation'
import {
  interpolateGlyphLayer,
  listMasterIdsNear,
} from '@/font/glyphInterpolation'
import type { FontLines } from '@/lib/fontFormats/verticalMetrics'
import { findLayerToCopy, hasDrawableLayer } from '@/lib/glyph/glyphBlankness'
import { hashString } from '@/lib/hash'
import { hasOwnOutline, withoutStroke } from '@/lib/strokes/stroke'

type Font = Pick<FontData, 'axes' | 'sources'> & FontLines

export interface MasterBeginning {
  kind: 'blank' | 'copy' | 'between'
  layer: GlyphLayerData
}

export const shapeOf = ({ paths, componentRefs }: GlyphLayerData) =>
  hashString(
    JSON.stringify([
      paths.map(({ closed, nodes }) => [
        closed,
        ...nodes.map(({ kind, x, y }) => [kind, x, y]),
      ]),
      componentRefs.map((ref) => ({ ...ref, id: null })),
    ])
  )

const toWhole = (path: PathData): PathData => {
  const nodes = path.nodes.map((node) => ({
    ...node,
    x: Math.round(node.x),
    y: Math.round(node.y),
  }))
  const whole = { ...path, nodes }
  // The centre line is still that of another master.
  return hasOwnOutline(whole) ? whole : withoutStroke(whole)
}

const interpolateBetween = (
  glyph: GlyphData,
  font: Font,
  masterId: string
): GlyphLayerData | null => {
  const { axes, sources } = font
  const axisList = axes?.axes ?? []
  const defaults = getDefaultLocation(axisList)
  const location = { ...defaults, ...sources?.[masterId]?.location }
  const drawn = listMasterIdsNear(glyph, font, location).flatMap((id) => {
    const layer = getGlyphMasterLayerForSource(glyph, id)
    return sources?.[id] && layer && hasDrawableLayer({ layer })
      ? [{ layer, place: { ...defaults, ...sources[id].location } }]
      : []
  })
  const isBetween =
    drawn.length > 1 &&
    axisList.every(({ name }) => {
      const values = drawn.map(({ place }) => place[name]!)
      return (
        Math.min(...values) <= location[name]! &&
        location[name]! <= Math.max(...values)
      )
    })
  if (!isBetween) return null
  const { layer, modelErrors } = interpolateGlyphLayer({
    glyph,
    axes,
    sources,
    location,
    includeBracketLayers: false,
    fontLines: font,
  })
  if (!layer || modelErrors.length > 0) return null
  const whole = {
    ...layer,
    paths: layer.paths.map(toWhole),
    metrics: { ...layer.metrics, width: Math.round(layer.metrics.width) },
  }
  // A corner of two axes can get the outline of just one master.
  const shape = shapeOf(whole)
  const isLike = drawn.map((one) => shapeOf(one.layer) === shape)
  return isLike.includes(true) && isLike.includes(false) ? null : whole
}

// What a master that a character is missing in begins with.
export const planMasterBeginning = (
  glyph: GlyphData,
  font: Font,
  masterId: string
): MasterBeginning => {
  const between = interpolateBetween(glyph, font, masterId)
  if (between) return { kind: 'between', layer: between }
  const layer = findLayerToCopy(glyph)
  return { kind: hasDrawableLayer({ layer }) ? 'copy' : 'blank', layer }
}
