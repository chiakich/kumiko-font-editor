import { describe, expect, it } from 'vitest'
import {
  buildGlyphLookupMap,
  computeCharsetCoverage,
} from '@/lib/charsetCoverage'
import type { GlyphData } from '@/domain'
import { normalizeGlyphToLayers } from '@/domain'

const makeGlyph = (input: {
  id: string
  unicode?: string | null
  drawn?: boolean
  width?: number
}): GlyphData =>
  normalizeGlyphToLayers({
    id: input.id,
    name: input.id,
    unicodes: input.unicode ? [input.unicode] : [],
    metrics: { width: input.width ?? 1000, lsb: 0, rsb: 0 },
    paths: input.drawn ? [{ id: 'p1', nodes: [], closed: true }] : [],
    components: [],
    componentRefs: [],
  }) as unknown as GlyphData

const toGlyphMap = (glyphs: GlyphData[]) =>
  Object.fromEntries(glyphs.map((glyph) => [glyph.id, glyph]))

describe('computeCharsetCoverage', () => {
  it('splits glyph names into drawn, empty, and missing', () => {
    const lookup = buildGlyphLookupMap(
      toGlyphMap([
        makeGlyph({ id: 'A', unicode: '0041', drawn: true }),
        makeGlyph({ id: 'B', unicode: '0042', drawn: false }),
      ])
    )
    const coverage = computeCharsetCoverage(
      {
        id: 'test',
        label: 'Test',
        group: 'latin',
        section: 'Basic',
        glyphNames: ['A', 'B', 'C'],
      },
      lookup
    )
    expect(coverage.drawnCount).toBe(1)
    expect(coverage.emptyGlyphNames).toEqual(['B'])
    expect(coverage.missingGlyphNames).toEqual(['C'])
    expect(coverage.drawnRatio).toBeCloseTo(1 / 3)
  })

  it('matches uniXXXX package names against glyph unicodes', () => {
    const lookup = buildGlyphLookupMap(
      toGlyphMap([makeGlyph({ id: 'cid12345', unicode: '8655', drawn: true })])
    )
    const coverage = computeCharsetCoverage(
      {
        id: 'test',
        label: 'Test',
        group: 'zh',
        section: 'Han',
        glyphNames: ['uni8655'],
      },
      lookup
    )
    expect(coverage.drawnCount).toBe(1)
    expect(coverage.missingGlyphNames).toEqual([])
  })

  const cover = (glyphs: GlyphData[], glyphNames: string[], nameInfo = {}) =>
    computeCharsetCoverage(
      {
        id: 'test',
        label: 'Test',
        group: 'latin',
        section: 'Basic',
        glyphNames,
      },
      buildGlyphLookupMap(toGlyphMap(glyphs)),
      new Map(Object.entries(nameInfo))
    )

  it('does not take a small letter for a capital', () => {
    const a = makeGlyph({ id: 'a', unicode: '0061', drawn: true })

    expect(cover([a], ['A', 'a']).missingGlyphNames).toEqual(['A'])
  })

  it('reads code points in names whatever their case', () => {
    const one = makeGlyph({ id: 'uni4e00', drawn: true })

    expect(cover([one], ['uni4E00']).missingGlyphNames).toEqual([])
    const vertical = makeGlyph({ id: 'uni30a1.vert', drawn: true })
    expect(
      cover([vertical], ['uni30A1.vert', 'uni30A1']).missingGlyphNames
    ).toEqual(['uni30A1'])
  })

  it('finds a glyph with a name of its own by its code points', () => {
    const glyph = makeGlyph({ id: 'cid00034', unicode: '0041', drawn: true })
    glyph.unicodes = ['0391', '0041']

    expect(
      cover([glyph], ['A'], { A: { unicode: '0041', production: null } })
        .missingGlyphNames
    ).toEqual([])
  })

  it('treats components-only glyphs as drawn', () => {
    const glyph = makeGlyph({ id: 'gou', drawn: false })
    glyph.layers!['public.default']!.componentRefs = [{ id: 'c1' } as never]
    const lookup = buildGlyphLookupMap(toGlyphMap([glyph]))
    const coverage = computeCharsetCoverage(
      {
        id: 'test',
        label: 'Test',
        group: 'zh',
        section: 'Han',
        glyphNames: ['gou'],
      },
      lookup
    )
    expect(coverage.drawnCount).toBe(1)
  })

  it('treats known blank glyphs as drawn', () => {
    const lookup = buildGlyphLookupMap(
      toGlyphMap([makeGlyph({ id: 'space', unicode: '0020', drawn: false })])
    )
    const coverage = computeCharsetCoverage(
      {
        id: 'test',
        label: 'Test',
        group: 'latin',
        section: 'Basic',
        glyphNames: ['space'],
      },
      lookup
    )
    expect(coverage.drawnCount).toBe(1)
    expect(coverage.emptyGlyphNames).toEqual([])
  })

  it('treats known blank glyphs as drawn even without advance width', () => {
    const lookup = buildGlyphLookupMap(
      toGlyphMap([
        makeGlyph({
          id: 'space',
          unicode: '0020',
          drawn: false,
          width: 0,
        }),
      ])
    )
    const coverage = computeCharsetCoverage(
      {
        id: 'test',
        label: 'Test',
        group: 'latin',
        section: 'Basic',
        glyphNames: ['space'],
      },
      lookup
    )
    expect(coverage.drawnCount).toBe(1)
    expect(coverage.emptyGlyphNames).toEqual([])
  })
})
