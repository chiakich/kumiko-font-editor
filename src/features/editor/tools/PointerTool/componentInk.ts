import {
  activeLayer,
  type FontData,
  type GlyphLayerData,
  type PathData,
} from '@/domain'
import { getComponentMatrix } from '@/domain/componentTransform'
import { getShownLayer } from '@/font/designspaceLocation'

const MAX_DEPTH = 8

// Outlines that a layer borrows from other glyphs, where they are drawn.
export const listComponentPaths = (
  layer: Pick<GlyphLayerData, 'componentRefs'>,
  fontData: FontData,
  sourceId: string | null,
  depth = 0
): PathData[] =>
  depth > MAX_DEPTH
    ? []
    : (layer.componentRefs ?? []).flatMap((ref) => {
        const glyph = fontData.glyphs[ref.glyphId]
        const source =
          getShownLayer(glyph, null, sourceId) ?? (glyph && activeLayer(glyph))
        if (!source) return []
        const { a, b, c, d, e, f } = getComponentMatrix(ref)
        return [
          ...source.paths,
          ...listComponentPaths(source, fontData, sourceId, depth + 1),
        ].map((path) => ({
          ...path,
          nodes: path.nodes.map((node) => ({
            ...node,
            x: a * node.x + c * node.y + e,
            y: b * node.x + d * node.y + f,
          })),
        }))
      })
