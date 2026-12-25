import { expect, it } from 'vitest'
import type { FontData, GlyphData, GlyphLayerData } from '@/domain'
import { buildFontGeometrySamples } from '@/lib/qualityCheck/glyphSampling'
import { applyGlyphTransfer, packGlyph } from '@/lib/qualityCheck/glyphTransfer'
import { resolveFontGlyphs } from '@/lib/qualityCheck/resolvedGlyph'

const glyph = (id: string, layer: Partial<GlyphLayerData>): GlyphData => ({
  id,
  name: id,
  unicodes: id.length === 1 ? [id.codePointAt(0)!.toString(16)] : [],
  activeLayerId: 'm',
  layers: {
    m: {
      id: 'm',
      name: 'm',
      type: 'master',
      paths: [
        {
          id: 'p',
          closed: true,
          nodes: [
            [0, 0],
            [900, 0],
            [900, 900],
          ].map(([x, y], index) => ({
            id: `${index}`,
            x: x!,
            y: y!,
            kind: 'oncurve',
            segmentType: 'line',
          })),
        },
      ],
      componentRefs: [],
      anchors: [],
      guidelines: [],
      metrics: { width: 1000, lsb: 0, rsb: 0 },
      ...layer,
    },
  },
})

const ref = (glyphId: string, piece?: object) => ({
  id: 'c',
  glyphId,
  x: 0,
  y: 0,
  scaleX: 1,
  scaleY: 1,
  rotation: 0,
  ...(piece && { sourceData: { glyphs: { fields: { piece } } } }),
})

it('measures the font without characters that are not all shown', () => {
  const corner = { hints: [{ type: 'Corner', name: '_corner.x' }] }
  const glyphs = [
    glyph('一', {}),
    glyph('二', { componentRefs: [ref('_part.x')] }),
    glyph('三', corner),
    glyph('四', { componentRefs: [ref('_part.x', { Width: 170 })] }),
    glyph('五', { componentRefs: [ref('_part.y')] }),
    glyph('_part.x', {}),
    glyph('_part.y', corner),
  ]
  const fontData = {
    glyphs: Object.fromEntries(glyphs.map((item) => [item.id, item])),
  } as FontData
  const resolved = resolveFontGlyphs(fontData)
  const inWorker: typeof resolved.glyphs = {}
  applyGlyphTransfer(inWorker, {
    glyphs: Object.values(resolved.glyphs).map(packGlyph),
    removedIds: [],
  })
  for (const glyphsOfFont of [resolved.glyphs, inWorker])
    expect(
      buildFontGeometrySamples({ ...resolved, glyphs: glyphsOfFont }).map(
        ({ character }) => character
      )
    ).toEqual(['一', '二'])
})
