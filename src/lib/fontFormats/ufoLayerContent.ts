import { serializeUfoColor } from '@/lib/color/kumikoColor'
import { pathToUfoContour } from '@/lib/fontFormats/ufoGlif'
import { toUfoGuideline } from '@/lib/fontFormats/ufoGuidelines'
import type { UfoGlyphRecord } from '@/lib/fontFormats/ufoTypes'
import { getKumikoComponentRefMatrix } from '@/lib/project/kumikoFontDataAdapter'
import type { KumikoGlyphLayerContentRecord } from '@/lib/project/kumikoProjectTypes'

export const toUfoLayerContent = (
  content: KumikoGlyphLayerContentRecord
): Pick<
  UfoGlyphRecord,
  'anchors' | 'guidelines' | 'contours' | 'components'
> => ({
  anchors: content.anchors.map((anchor) => ({
    x: anchor.x,
    y: anchor.y,
    name: anchor.name,
    color: serializeUfoColor(anchor.color),
    identifier: anchor.identifier ?? null,
  })),
  guidelines: content.guidelines.map(toUfoGuideline),
  contours: content.paths.map((path) => pathToUfoContour(path)),
  components: content.componentRefs.map((component) => {
    const matrix = getKumikoComponentRefMatrix(component)
    // Only the parts of the transform that differ from the format's defaults.
    // Writing xScale="1" on an unscaled component put an attribute in every
    // composed glyph that the source never had — and in a CJK font almost
    // every glyph is composed.
    return {
      base: component.glyphId,
      identifier: component.identifier ?? null,
      ...(matrix.a !== 1 ? { xScale: matrix.a } : {}),
      ...(matrix.b !== 0 ? { xyScale: matrix.b } : {}),
      ...(matrix.c !== 0 ? { yxScale: matrix.c } : {}),
      ...(matrix.d !== 1 ? { yScale: matrix.d } : {}),
      ...(matrix.e !== 0 ? { xOffset: matrix.e } : {}),
      ...(matrix.f !== 0 ? { yOffset: matrix.f } : {}),
    }
  }),
})
