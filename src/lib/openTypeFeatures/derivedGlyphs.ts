import { isValidGlyphName } from '@/lib/openTypeFeatures/validationNames'
import type { FontData, GlyphData, GlyphLayerData } from '@/domain'
import { getActiveLayerId } from '@/domain/glyphLayer'
import { listGlyphLayers } from '@/domain/glyphLayerOps'

// A glyph that lacks one of the masters cannot be interpolated.
const listDrawnLayers = (glyph: GlyphData): GlyphLayerData[] => {
  const activeId = getActiveLayerId(glyph)
  const layers = listGlyphLayers(glyph)
  const masters = layers.filter(
    (layer) => (layer.type ?? 'master') === 'master'
  )
  return masters.length > 0
    ? masters
    : layers.filter((layer) => layer.id === activeId)
}

const makeGlyph = (
  id: string,
  layers: GlyphLayerData[],
  activeLayerId: string
): Pick<
  GlyphData,
  'id' | 'name' | 'unicodes' | 'activeLayerId' | 'layerOrder' | 'layers'
> => ({
  id,
  name: id,
  unicodes: [],
  activeLayerId: layers.some((layer) => layer.id === activeLayerId)
    ? activeLayerId
    : layers[0]!.id,
  layerOrder: layers.map((layer) => layer.id),
  layers: Object.fromEntries(layers.map((layer) => [layer.id, layer])),
})

const joinLayers = (
  base: GlyphLayerData,
  components: ReadonlyArray<{ glyphId: string; layer: GlyphLayerData }>
): GlyphLayerData => {
  let cursorX = 0
  const paths: GlyphLayerData['paths'] = []
  const componentRefs: GlyphLayerData['componentRefs'] = []
  components.forEach(({ glyphId, layer }, index) => {
    const prefix = `${glyphId}_${index}`
    for (const path of layer.paths) {
      paths.push({
        ...path,
        id: `${prefix}_${path.id}`,
        nodes: path.nodes.map((node) => ({
          ...node,
          id: `${prefix}_${node.id}`,
          x: Math.round(node.x + cursorX),
        })),
      })
    }
    for (const ref of layer.componentRefs) {
      componentRefs.push({
        ...ref,
        id: `${prefix}_${ref.id}`,
        x: ref.x + cursorX,
      })
    }
    cursorX += layer.metrics.width
  })
  return {
    id: base.id,
    name: base.name,
    type: 'master',
    associatedMasterId: base.associatedMasterId ?? base.id,
    paths,
    componentRefs,
    anchors: [],
    guidelines: [],
    metrics: { width: cursorX, lsb: 0, rsb: cursorX },
  }
}

// Sets the outlines of the components side by side as a start for a ligature.
export function makeCompositeGlyphFromComponents(
  fontData: FontData,
  glyphId: string,
  componentGlyphIds: string[]
): GlyphData | null {
  if (!isValidGlyphName(glyphId) || fontData.glyphs[glyphId]) return null
  const glyphs = componentGlyphIds.map((id) => fontData.glyphs[id])
  const [first] = glyphs
  if (!first) return null

  const layers = listDrawnLayers(first).flatMap((base) => {
    const parts = glyphs.flatMap((glyph) => {
      const layer = glyph?.layers?.[base.id]
      return glyph && layer ? [{ glyphId: glyph.id, layer }] : []
    })
    return parts.length === glyphs.length ? [joinLayers(base, parts)] : []
  })
  if (layers.length === 0) return null

  return {
    ...makeGlyph(glyphId, layers, getActiveLayerId(first)),
    export: true,
  }
}

export function makeEditableGlyphCopy(
  fontData: FontData,
  glyphId: string,
  sourceGlyphId: string
): GlyphData | null {
  if (!isValidGlyphName(glyphId) || fontData.glyphs[glyphId]) return null
  const source = fontData.glyphs[sourceGlyphId]
  const sourceLayers = source ? listDrawnLayers(source) : []
  if (!source || sourceLayers.length === 0) return null

  const rename = <T extends { id: string }>(items: T[] | undefined): T[] =>
    (items ?? []).map((item) => ({ ...item, id: `${glyphId}_${item.id}` }))
  const layers = sourceLayers.map(
    (layer): GlyphLayerData => ({
      id: layer.id,
      name: layer.name,
      type: 'master',
      associatedMasterId: layer.associatedMasterId ?? layer.id,
      paths: rename(layer.paths).map((path) => ({
        ...path,
        nodes: rename(path.nodes),
      })),
      componentRefs: rename(layer.componentRefs),
      anchors: rename(layer.anchors),
      guidelines: rename(layer.guidelines),
      metrics: layer.metrics,
      verticalMetrics: layer.verticalMetrics,
    })
  )
  return {
    ...source,
    // These name the source in exports and in the repository.
    production: null,
    sourceData: undefined,
    ...makeGlyph(glyphId, layers, getActiveLayerId(source)),
  }
}
