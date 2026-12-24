import { describe, expect, it } from 'vitest'
import {
  faultDismissalKey,
  listGlyphFaults,
} from '@/lib/qualityCheck/glyphFaults'
import { buildQualityReport } from '@/lib/qualityCheck/qualityLint'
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

const issueKeys = (fontData: FontData, dirtyGlyphIds: string[] = []) =>
  buildQualityReport({
    fontData,
    scope: dirtyGlyphIds.length ? 'changed' : 'font',
    dirtyGlyphIds,
    deletedGlyphIds: [],
  }).issues.map((issue) => issue.id)

describe('quality lint report', () => {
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

    const report = buildQualityReport({
      fontData,
      scope: 'font',
      dirtyGlyphIds: [],
      deletedGlyphIds: [],
    })

    expect(report.summary.blockingCount).toBe(2)
    expect(report.summary.hasBlockingIssues).toBe(true)
    expect(report.issues.map((issue) => issue.id)).toContain(
      'broken:invalid-coordinates'
    )
    expect(report.issues.map((issue) => issue.id)).toContain('broken:open-path')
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
      buildQualityReport({ fontData, scope: 'font', dismissals: known })
        .issues.filter(({ faultId }) => faultId)
        .map(({ id }) => id)

    expect(keysWith()).toEqual(
      expect.arrayContaining(['A:open-path', 'A:doubled-contour'])
    )
    expect(keysWith(dismissals)).toEqual(['A:open-path'])
  })

  it('uses the changed scope and deleted count in summaries', () => {
    const fontData = makeFontData([
      makeGlyph('dirty', { paths: [makePath('open', [[0, 0]], false)] }),
      makeGlyph('untouched', {
        paths: [makePath('untouched_open', [[0, 0]], false)],
      }),
    ])
    const report = buildQualityReport({
      fontData,
      scope: 'changed',
      dirtyGlyphIds: ['dirty'],
      deletedGlyphIds: ['deleted.glif'],
    })

    expect(report.summary.glyphCount).toBe(1)
    expect(report.summary.deletedCount).toBe(1)
    expect(report.issues.map((issue) => issue.glyphId)).toEqual(['dirty'])
  })

  it('skips metadata-only glyphs instead of reporting them as empty outlines', () => {
    const metadataOnly: GlyphData = {
      id: 'metadata',
      name: 'metadata',
      unicodes: [],
      layerOrder: ['public.default'],
    }
    const loaded = makeGlyph('loaded')
    const fontData = makeFontData([metadataOnly, loaded])

    const fontReport = buildQualityReport({
      fontData,
      scope: 'font',
      dirtyGlyphIds: [],
      deletedGlyphIds: [],
    })
    const changedReport = buildQualityReport({
      fontData,
      scope: 'changed',
      dirtyGlyphIds: ['metadata', 'loaded'],
      deletedGlyphIds: [],
    })

    expect(fontReport.glyphs.map((glyph) => glyph.id)).toEqual(['loaded'])
    expect(changedReport.glyphs.map((glyph) => glyph.id)).toEqual(['loaded'])
    expect(fontReport.issues.map((issue) => issue.glyphId)).not.toContain(
      'metadata'
    )
  })
})
