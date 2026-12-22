import { describe, expect, it } from 'vitest'
import {
  createEmptyOpenTypeFeaturesState,
  deleteAnchorBehavior,
  deriveGlyphAnchorBehaviors,
  upsertAnchorBehavior,
  type OpenTypeFeaturesState,
} from '@/lib/openTypeFeatures'
import {
  makeCompositeGlyphFromComponents,
  makeEditableGlyphCopy,
} from '@/lib/openTypeFeatures/derivedGlyphs'
import type { FontData, GlyphData } from '@/domain'
import { getGlyphLayer, normalizeGlyphToLayers } from '@/domain'

describe('glyph edits made for OpenType rules', () => {
  it('creates an editable output glyph from source glyph outlines', () => {
    const fontData = makeFontData(createEmptyOpenTypeFeaturesState())
    const glyph = makeCompositeGlyphFromComponents(fontData, 'f_t', ['f', 't'])
    const layer = getGlyphLayer(glyph ?? undefined, null)

    expect(glyph).toMatchObject({ id: 'f_t' })
    expect(layer).toMatchObject({
      componentRefs: [],
      metrics: { width: 900, lsb: 0, rsb: 900 },
    })
    expect(layer?.paths.map((path) => path.id)).toEqual([
      'f_0_f_path',
      't_1_t_path',
    ])
    expect(layer?.paths[0]?.nodes[0]).toMatchObject({
      id: 'f_0_f_node_0',
      x: 0,
    })
    expect(layer?.paths[1]?.nodes[0]).toMatchObject({
      id: 't_1_t_node_0',
      x: 500,
    })
  })

  it('duplicates a source glyph as an editable alternate glyph', () => {
    const fontData = makeFontData(createEmptyOpenTypeFeaturesState())
    const glyph = makeEditableGlyphCopy(fontData, 'f.alt', 'f')
    const layer = getGlyphLayer(glyph ?? undefined, null)

    expect(glyph).toMatchObject({ id: 'f.alt', name: 'f.alt', unicodes: [] })
    expect(layer?.metrics).toMatchObject({ width: 500, lsb: 0, rsb: 500 })
    expect(layer?.paths[0]?.id).toBe('f.alt_f_path')
    expect(layer?.paths[0]?.nodes[0]?.id).toBe('f.alt_f_node_0')
  })

  it('edits glyph anchors and syncs OpenType anchor definitions', () => {
    const fontData = makeFontData(createEmptyOpenTypeFeaturesState())
    const nextFontData = upsertAnchorBehavior(fontData, {
      glyphId: 'f',
      name: 'top',
      x: 250,
      y: 700,
    })

    expect(getGlyphLayer(nextFontData.glyphs.f, null)?.anchors).toMatchObject([
      {
        name: 'top',
        x: 250,
        y: 700,
      },
    ])
    expect(nextFontData.openTypeFeatures?.anchors).toMatchObject([
      {
        glyph: 'f',
        name: 'top',
        x: 250,
        y: 700,
      },
    ])
    expect(deriveGlyphAnchorBehaviors(nextFontData, 'f')).toMatchObject([
      {
        glyphId: 'f',
        name: 'top',
        kind: 'base',
        status: [],
      },
    ])
  })

  it('does not synthesize layers when editing metadata-only glyph anchors', () => {
    const fontData = makeFontData(createEmptyOpenTypeFeaturesState())
    fontData.glyphs.A = makeMetadataGlyph('A')

    const nextFontData = upsertAnchorBehavior(fontData, {
      glyphId: 'A',
      name: 'top',
      x: 250,
      y: 700,
    })

    expect(nextFontData).toBe(fontData)
    expect(nextFontData.glyphs.A.layers).toBeUndefined()
    expect(deriveGlyphAnchorBehaviors(nextFontData, 'A')).toEqual([])
    expect(deleteAnchorBehavior(nextFontData, 'A', 'anchor_A_top')).toBe(
      nextFontData
    )
  })

  it('does not copy metadata-only glyphs as empty editable outlines', () => {
    const fontData = makeFontData(createEmptyOpenTypeFeaturesState())
    fontData.glyphs.A = makeMetadataGlyph('A')

    expect(makeEditableGlyphCopy(fontData, 'A.alt', 'A')).toBeNull()
  })

  it('keeps every master in copies and ligatures', () => {
    const fontData = makeFontData(createEmptyOpenTypeFeaturesState())
    for (const id of ['f', 't']) {
      const glyph = fontData.glyphs[id]
      const regular = getGlyphLayer(glyph, null)!
      fontData.glyphs[id] = {
        ...glyph,
        production: 'source-name',
        layerOrder: [regular.id, 'bold', 'backup'],
        layers: {
          [regular.id]: regular,
          bold: { ...regular, id: 'bold', associatedMasterId: 'bold' },
          backup: { ...regular, id: 'backup', type: 'backup' },
        },
      }
    }
    const copy = makeEditableGlyphCopy(fontData, 'f.alt', 'f')
    const ligature = makeCompositeGlyphFromComponents(fontData, 'f_t', [
      'f',
      't',
    ])
    expect(copy?.layerOrder).toEqual([fontData.glyphs.f.activeLayerId, 'bold'])
    expect(copy?.production).toBeNull()
    expect(ligature?.layers?.bold?.metrics.width).toBe(900)
  })
})

function makeFontData(openTypeFeatures: OpenTypeFeaturesState): FontData {
  return {
    glyphs: {
      f: makeGlyph('f', 500),
      i: makeGlyph('i', 240),
      t: makeGlyph('t', 400),
      f_i: makeGlyph('f_i', 740),
    },
    openTypeFeatures,
  }
}

function makeGlyph(id: string, width: number): GlyphData {
  return normalizeGlyphToLayers({
    id,
    name: id,
    unicodes: [],
    paths: [
      {
        id: `${id}_path`,
        closed: true,
        nodes: [
          {
            id: `${id}_node_0`,
            x: 0,
            y: 0,
            kind: 'oncurve',
            segmentType: 'line',
          },
          {
            id: `${id}_node_1`,
            x: width,
            y: 0,
            kind: 'oncurve',
            segmentType: 'line',
          },
        ],
      },
    ],
    components: [],
    componentRefs: [],
    anchors: [],
    guidelines: [],
    metrics: {
      width,
      lsb: 0,
      rsb: width,
    },
  } as unknown as GlyphData)
}

function makeMetadataGlyph(id: string): GlyphData {
  return {
    id,
    name: id,
    unicodes: [],
    layerOrder: ['public.default'],
  }
}
