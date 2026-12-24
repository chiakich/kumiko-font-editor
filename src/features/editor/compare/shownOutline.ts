import type { FontData, GlyphData, GlyphLayerData, PathData } from '@/domain'
import { getComponentMatrix } from '@/domain/componentTransform'
import {
  getGlyphComponentGlyphIds,
  isGlyphGeometryLoaded,
} from '@/domain/glyphGeometryState'
import {
  findSourceIdAtLocation,
  getBatchLayer,
  getGlyphMasterLayerForSource,
  getShownLayer,
  isInterpolatedGlyphLocation,
} from '@/font/designspaceLocation'
import { interpolateGlyphLayer } from '@/font/glyphInterpolation'
import type { GlobalState } from '@/store/types'

const MAX_COMPONENT_DEPTH = 8

export type ShownPlace = Pick<GlobalState, 'editLocation' | 'activeMasterId'>

export type ShownFont = Pick<FontData, 'glyphs' | 'axes' | 'sources'>

// Of any glyph but the edited one, which may show a backup.
const masterLayerOf = (
  font: ShownFont,
  glyph: GlyphData,
  { editLocation, activeMasterId }: ShownPlace
): GlyphLayerData | null => {
  if (isInterpolatedGlyphLocation(font as FontData, glyph, editLocation)) {
    const { layer, baseLayer } = interpolateGlyphLayer({
      glyph,
      axes: font.axes,
      sources: font.sources,
      location: editLocation,
    })
    return layer ?? baseLayer
  }
  const sourceId =
    findSourceIdAtLocation(font, editLocation, activeMasterId) ?? activeMasterId
  return (
    getGlyphMasterLayerForSource(glyph, sourceId) ?? getBatchLayer(glyph, null)
  )
}

// Each component by itself, as one that is mirrored and one that is not cut
// holes into each other when they are filled together.
const listShapes = (
  font: ShownFont,
  layer: GlyphLayerData,
  place: ShownPlace,
  visited: string[]
): PathData[][] => [
  layer.paths,
  ...layer.componentRefs.map((ref) => {
    const glyph = font.glyphs[ref.glyphId]
    if (
      !glyph ||
      !isGlyphGeometryLoaded(glyph) ||
      visited.includes(glyph.id) ||
      visited.length > MAX_COMPONENT_DEPTH
    ) {
      return []
    }
    const inner = masterLayerOf(font, glyph, place)
    const { a, b, c, d, e, f } = getComponentMatrix(ref)
    return inner
      ? listShapes(font, inner, place, [...visited, glyph.id])
          .flat()
          .map((path) => ({
            ...path,
            nodes: path.nodes.map((node) => ({
              ...node,
              x: a * node.x + c * node.y + e,
              y: b * node.x + d * node.y + f,
            })),
          }))
      : []
  }),
]

const readLayer = (
  font: ShownFont,
  glyph: GlyphData,
  layer: GlyphLayerData,
  place: ShownPlace
) => {
  const shapes = listShapes(font, layer, place, [glyph.id])
  return { shapes, paths: shapes.flat(), advance: layer.metrics.width }
}

export const readComparedOutline = (
  font: ShownFont,
  glyph: GlyphData,
  place: ShownPlace
) => {
  const layer = isGlyphGeometryLoaded(glyph)
    ? masterLayerOf(font, glyph, place)
    : null
  return layer ? readLayer(font, glyph, layer, place) : null
}

export const readEditedOutline = (
  font: ShownFont,
  glyph: GlyphData,
  place: ShownPlace & Pick<GlobalState, 'selectedLayerId'>
) => {
  if (!isGlyphGeometryLoaded(glyph)) return null
  if (
    isInterpolatedGlyphLocation(font as FontData, glyph, place.editLocation)
  ) {
    return readComparedOutline(font, glyph, place)
  }
  const layer = getShownLayer(
    glyph,
    place.selectedLayerId,
    findSourceIdAtLocation(font, place.editLocation, place.activeMasterId)
  )
  return layer ? readLayer(font, glyph, layer, place) : null
}

// The glyph, and all that its components draw.
export const listDrawnGlyphs = (
  glyphs: FontData['glyphs'],
  glyphId: string
) => {
  const drawn = new Map<string, GlyphData>()
  const visit = (id: string) => {
    const glyph = glyphs[id]
    if (!glyph || drawn.has(id)) return
    drawn.set(id, glyph)
    getGlyphComponentGlyphIds(glyph).forEach(visit)
  }
  visit(glyphId)
  return [...drawn.values()]
}
