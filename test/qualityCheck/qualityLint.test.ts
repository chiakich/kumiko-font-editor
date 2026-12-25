import { describe, expect, it } from 'vitest'
import {
  faultDismissalKey,
  listGlyphFaults,
} from '@/lib/qualityCheck/glyphFaults'
import {
  buildQualityReport,
  inspectGlyph,
} from '@/lib/qualityCheck/qualityLint'
import type { QualityDismissals } from '@/lib/qualityCheck/qualityDismissals'
import type { FontData, GlyphData, PathData } from '@/domain'
import { normalizeGlyphToLayers } from '@/domain'

const makePath = (
  id: string,
  points: Array<[number, number]>,
  closed = true
): PathData => ({
  id,
  closed,
  nodes: points.map(([x, y], index) => ({
    id: `${id}_${index}`,
    x,
    y,
    kind: 'oncurve',
    segmentType: 'line',
  })),
})

const makeGlyph = (id: string, overrides: Partial<GlyphData> = {}): GlyphData =>
  normalizeGlyphToLayers({
    id,
    name: id,
    paths: [],
    components: [],
    componentRefs: [],
    anchors: [],
    guidelines: [],
    metrics: { lsb: 0, rsb: 0, width: 1000 },
    ...overrides,
  })

const makeFontData = (glyphs: GlyphData[]): FontData => ({
  glyphs: Object.fromEntries(glyphs.map((glyph) => [glyph.id, glyph])),
  glyphOrder: glyphs.map((glyph) => glyph.id),
  unitsPerEm: 1000,
})

const reportOf = (
  fontData: FontData,
  options: { dismissals?: QualityDismissals; deletedCount?: number } = {}
) =>
  buildQualityReport({
    fontData,
    inspections: Object.values(fontData.glyphs).map((glyph) =>
      inspectGlyph(glyph, fontData)
    ),
    ...options,
  })

const issueKeys = (fontData: FontData) =>
  reportOf(fontData).issues.map((issue) => issue.id)

describe('quality lint report', () => {
  it('names a problem by the character rather than by its code', () => {
    const problem = { metrics: { lsb: 0, rsb: 0, width: 500 } }
    const fontData = makeFontData([
      makeGlyph('uni571D', { unicodes: ['571D'], ...problem }),
      makeGlyph('uni3000', {
        unicodes: ['3000'],
        paths: [makePath('a', [], false)],
      }),
    ])
    const labels = reportOf(fontData).issues.map((issue) => issue.glyphLabel)
    expect(new Set(labels)).toEqual(new Set(['圝', 'uni3000']))
  })

  it('reports blocking path and coordinate issues', () => {
    const fontData = makeFontData([
      makeGlyph('broken', {
        paths: [
          makePath(
            'open',
            [
              [0, 0],
              [100, Number.NaN],
            ],
            false
          ),
        ],
      }),
    ])

    const report = reportOf(fontData)

    expect(report.summary.blockingCount).toBe(2)
    expect(report.summary.hasBlockingIssues).toBe(true)
    expect(report.issues.map((issue) => issue.id)).toContain(
      'broken:invalid-coordinates'
    )
    expect(report.issues.map((issue) => issue.id)).toContain('broken:open-path')
  })

  it('says nothing of lines that have to be open in Glyphs', () => {
    const line = makePath(
      'line',
      [
        [0, 0],
        [300, 0],
        [300, 300],
      ],
      false
    )
    const stroked = {
      ...line,
      sourceData: { glyphs: { fields: { attr: { strokeWidth: 40 } } } },
    }
    const keysOf = (name: string, path: PathData) =>
      issueKeys(makeFontData([makeGlyph(name, { paths: [path] })]))
    expect(keysOf('a', line)).toContain('a:open-path')
    expect(keysOf('a', stroked)).not.toContain('a:open-path')
    expect(keysOf('_corner.x', line)).not.toContain('_corner.x:open-path')
  })

  it('reports component missing sources and cycles', () => {
    const a = makeGlyph('a', {
      componentRefs: [
        {
          id: 'a_b',
          glyphId: 'b',
          x: 0,
          y: 0,
          scaleX: 1,
          scaleY: 1,
          rotation: 0,
        },
      ],
    })
    const b = makeGlyph('b', {
      componentRefs: [
        {
          id: 'b_a',
          glyphId: 'a',
          x: 0,
          y: 0,
          scaleX: 1,
          scaleY: 1,
          rotation: 0,
        },
        {
          id: 'b_missing',
          glyphId: 'missing',
          x: 0,
          y: 0,
          scaleX: 1,
          scaleY: 1,
          rotation: 0,
        },
      ],
    })

    const keys = issueKeys(makeFontData([a, b]))

    expect(keys).toContain('a:component-cycle')
    expect(keys).toContain('b:component-cycle')
    expect(keys).toContain('b:missing-components')
  })

  it('reports nested contours with the same direction', () => {
    const fontData = makeFontData([
      makeGlyph('counter', {
        paths: [
          makePath('outer', [
            [0, 0],
            [100, 0],
            [100, 100],
            [0, 100],
          ]),
          makePath('inner', [
            [20, 20],
            [80, 20],
            [80, 80],
            [20, 80],
          ]),
        ],
      }),
    ])

    expect(issueKeys(fontData)).toContain('counter:nested-contour-direction')
  })

  it('does not take a stroke in the box of another for a hole', () => {
    const fontData = makeFontData([
      makeGlyph('angle', {
        paths: [
          makePath('angle', [
            [0, 0],
            [100, 0],
            [100, 10],
            [10, 10],
            [10, 100],
            [0, 100],
          ]),
          makePath('dot', [
            [50, 50],
            [70, 50],
            [70, 70],
            [50, 70],
          ]),
        ],
      }),
    ])

    expect(issueKeys(fontData)).not.toContain('angle:nested-contour-direction')
  })

  it('leaves out what was marked as not a problem, but not what blocks', () => {
    const square: Array<[number, number]> = [
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100],
    ]
    const fontData = makeFontData([
      makeGlyph('A', {
        paths: [
          makePath('one', square),
          makePath('two', square),
          makePath(
            'open',
            [
              [300, 0],
              [400, 0],
              [400, 90],
            ],
            false
          ),
        ],
      }),
    ])
    const faults = listGlyphFaults(fontData, fontData.glyphs.A!)
    const dismissals = {
      A: Object.fromEntries(
        faults.map((fault) => [faultDismissalKey(fault), 1])
      ),
    }
    const keysWith = (known?: typeof dismissals) =>
      reportOf(fontData, { dismissals: known })
        .issues.filter(({ faultId }) => faultId)
        .map(({ id }) => id)

    expect(keysWith()).toEqual(
      expect.arrayContaining(['A:open-path', 'A:doubled-contour'])
    )
    expect(keysWith(dismissals)).toEqual(['A:open-path'])
  })

  it('counts what was deleted only where it is told', () => {
    const fontData = makeFontData([
      makeGlyph('open', { paths: [makePath('open', [[0, 0]], false)] }),
    ])

    expect(reportOf(fontData).summary).toMatchObject({
      glyphCount: 1,
      deletedCount: null,
    })
    expect(reportOf(fontData, { deletedCount: 1 }).summary.deletedCount).toBe(1)
  })
})
