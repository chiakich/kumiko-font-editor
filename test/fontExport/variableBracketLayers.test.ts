import 'fake-indexeddb/auto'

import { expect, it, vi } from 'vitest'
import type { FontData, GlyphData, GlyphLayerData } from '@/domain'
import { interpolateGlyphLayer } from '@/font/glyphInterpolation'
import { exportCanonicalProjectAsVariableOtfs } from '@/lib/fontFormats/canonicalBinaryExport'
import {
  buildVariableFontWithFontToolsRuntime,
  compileWithFontToolsRuntime,
  getFontToolsRuntime,
} from '@/lib/openTypeFeatures/fontToolsPyodideRuntime'
import { saveProjectDraft } from '@/lib/project/projectRepository'

vi.stubGlobal('self', { location: { href: 'http://localhost' } })
vi.mock('pyodide', async (importOriginal) => {
  const pyodide = await importOriginal<typeof import('pyodide')>()
  return { ...pyodide, loadPyodide: () => pyodide.loadPyodide() }
})
vi.mock('@/lib/openTypeFeatures/openTypeFeatureCompilerWorkerClient', () => ({
  compileFontWithFeatures: (
    ...args: Parameters<typeof compileWithFontToolsRuntime>
  ) => compileWithFontToolsRuntime(...args),
}))
vi.mock('@/lib/fontFormats/variableFontExportWorkerClient', () => ({
  buildVariableFontWithFontTools: async (
    designspaceText: string,
    masters: { fileName: string; fontBuffer: ArrayBuffer }[]
  ) =>
    (
      await buildVariableFontWithFontToolsRuntime({
        designspaceText,
        masters: structuredClone(masters, {
          transfer: masters.map(({ fontBuffer }) => fontBuffer),
        }),
      })
    ).fontBuffer,
}))

// Drawn from 0 to its width, so outline and advance have to agree.
const makeLayer = (
  id: string,
  width: number,
  extra: Partial<GlyphLayerData> = {},
  corners = 3
): GlyphLayerData => ({
  id,
  name: id,
  type: 'master',
  associatedMasterId: id,
  paths: [
    {
      id: 'p',
      closed: true,
      nodes: [
        [0, 0],
        [width, 0],
        [width, 500],
        [0, 500],
      ]
        .slice(0, corners)
        .map(([x, y], index) => ({
          id: `n${index}`,
          kind: 'oncurve' as const,
          segmentType: 'line' as const,
          x: x!,
          y: y!,
        })),
    },
  ],
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { lsb: 0, rsb: 0, width },
  ...extra,
})

const bracket = (
  id: string,
  master: string,
  [min, max]: [number?, number?],
  width: number,
  corners?: number
) =>
  makeLayer(
    id,
    width,
    {
      type: 'bracket',
      associatedMasterId: master,
      bracketAxisRules: {
        Weight: {
          ...(min === undefined ? {} : { min }),
          ...(max === undefined ? {} : { max }),
        },
      },
    },
    corners
  )

const makeGlyph = (id: string, brackets: GlyphLayerData[]): GlyphData => {
  const layers = [makeLayer('Light', 500), makeLayer('Black', 700), ...brackets]
  return {
    id,
    name: id,
    unicodes: id.length === 1 ? [id.charCodeAt(0).toString(16)] : [],
    activeLayerId: 'Light',
    layerOrder: layers.map((layer) => layer.id),
    layers: Object.fromEntries(layers.map((layer) => [layer.id, layer])),
  }
}

const makeFontData = (glyphs: Record<string, GlyphLayerData[]>): FontData => ({
  glyphs: Object.fromEntries(
    Object.entries({ '.notdef': [], ...glyphs }).map(([id, brackets]) => [
      id,
      makeGlyph(id, brackets),
    ])
  ),
  glyphOrder: ['.notdef', ...Object.keys(glyphs)],
  fontInfo: { familyName: 'Test', customData: {} },
  axes: {
    axes: [
      {
        name: 'Weight',
        label: 'Weight',
        tag: 'wght',
        minValue: 100,
        defaultValue: 100,
        maxValue: 900,
      },
    ],
    mappings: [],
  },
  sources: {
    Light: { id: 'Light', name: 'Light', location: { Weight: 100 } },
    Black: { id: 'Black', name: 'Black', location: { Weight: 900 } },
  },
  unitsPerEm: 1000,
})

const WEIGHTS = [100, 200, 300, 400, 500, 600, 700, 800, 900]

// The width of each encoded glyph at every weight, once substitutions ran.
const readExport = async (id: string, fontData: FontData) => {
  await saveProjectDraft({ id, title: id, lastModified: 1, fontData })
  const { fonts } = await exportCanonicalProjectAsVariableOtfs({
    projectId: id,
  })
  const [{ blob }] = fonts
  const { pyodide } = await getFontToolsRuntime()
  pyodide.FS.writeFile('/tmp/vf.otf', new Uint8Array(await blob.arrayBuffer()))
  return JSON.parse(
    pyodide.runPython(`
import json
from fontTools.pens.boundsPen import BoundsPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

widths = {}
order = TTFont("/tmp/vf.otf").getGlyphOrder()
for weight in ${JSON.stringify(WEIGHTS)}:
    font = instantiateVariableFont(TTFont("/tmp/vf.otf"), {"wght": weight})
    gsub, glyphs = font["GSUB"].table, font.getGlyphSet()
    lookups = sorted({
        index
        for record in gsub.FeatureList.FeatureRecord
        for index in record.Feature.LookupListIndex
    })
    for code, name in font.getBestCmap().items():
        base = name
        for index in lookups:
            for table in gsub.LookupList.Lookup[index].SubTable:
                name = table.mapping.get(name, name)
        pen = BoundsPen(glyphs)
        glyphs[name].draw(pen)
        assert abs(pen.bounds[2] - glyphs[name].width) <= 1
        widths.setdefault(base, []).append(round(glyphs[name].width))
kerned = set()
if "GPOS" in font:
    for lookup in font["GPOS"].table.LookupList.Lookup:
        for table in lookup.SubTable:
            kerned.update(getattr(table, "ExtSubTable", table).Coverage.glyphs)
json.dumps({"widths": widths, "order": order, "kerned": sorted(kerned)})
`) as string
  ) as { widths: Record<string, number[]>; order: string[]; kerned: string[] }
}

const previewWidths = (fontData: FontData, id: string) =>
  WEIGHTS.map((weight) =>
    Math.round(
      interpolateGlyphLayer({
        glyph: fontData.glyphs[id]!,
        axes: fontData.axes,
        sources: fontData.sources,
        location: { Weight: weight },
      }).layer!.metrics.width
    )
  )

it('draws the bracket layer of each master in one substitute', async () => {
  const fontData = makeFontData({
    A: [
      bracket('light-alt', 'Light', [600], 110),
      bracket('black-alt', 'Black', [600], 510),
    ],
  })
  const { widths, order } = await readExport('masters', fontData)
  expect(widths.A).toEqual([500, 525, 550, 575, 600, 360, 410, 460, 510])
  expect(order.filter((name) => name.includes('bracket'))).toEqual([
    'A.bracket.light-alt',
  ])
}, 180000)

it('switches like the editor where rules are alone, nested or overlap', async () => {
  const fontData = makeFontData({
    A: [bracket('one', 'Light', [600], 110)],
    // Names in both orders, as compilers sort the substitutions by them.
    B: [
      bracket('a', 'Light', [300], 120),
      bracket('b', 'Black', [300], 520),
      bracket('c', 'Light', [600], 130),
      bracket('d', 'Black', [600], 530),
    ],
    C: [
      bracket('d', 'Light', [300], 120),
      bracket('c', 'Black', [300], 520),
      bracket('b', 'Light', [600], 130),
      bracket('a', 'Black', [600], 530),
    ],
    D: [
      bracket('narrow', 'Light', [600], 130),
      bracket('wide', 'Light', [300], 120),
    ],
    E: [
      bracket('wide', 'Light', [300], 120),
      bracket('narrow', 'Black', [600], 530),
    ],
    F: [
      bracket('z', 'Light', [250, 650], 140),
      bracket('y', 'Black', [250, 650], 540),
      bracket('x', 'Light', [450, 850], 150),
      bracket('w', 'Black', [450, 850], 550),
    ],
    G: [
      bracket('left', 'Light', [undefined, 550], 160),
      bracket('right', 'Black', [450], 560),
    ],
  })
  const { widths } = await readExport('regions', fontData)
  for (const id of 'ABCDEFG') {
    const preview = previewWidths(fontData, id)
    // Fonts may round halves the other way.
    const isSame = preview.map(
      (width, index) => Math.abs(width - widths[id]![index]!) <= 1
    )
    expect([id, isSame, preview, widths[id]]).toEqual([
      id,
      preview.map(() => true),
      preview,
      widths[id],
    ])
  }
}, 180000)

it('keeps the outline of a bracket layer that does not fit the masters', async () => {
  const { widths } = await readExport(
    'constant',
    makeFontData({ A: [bracket('alt', 'Light', [600], 110, 4)] })
  )
  expect(widths.A).toEqual([500, 525, 550, 575, 600, 110, 110, 110, 110])
}, 180000)

it('keeps the outline that older versions read for all masters', async () => {
  const alt = bracket('alt', 'Light', [600], 110)
  const { widths } = await readExport(
    'older',
    makeFontData({
      A: [{ ...alt, sourceData: { ufo: { ufoId: 'Light' } } }],
    })
  )
  expect(widths.A).toEqual([500, 525, 550, 575, 600, 110, 110, 110, 110])
}, 180000)

it('names substitutes so that they are kerned like their glyph', async () => {
  const { order, kerned } = await readExport('kerned', {
    ...makeFontData({
      A: [
        bracket('x (Bold)', 'Light', [300, 700], 110),
        bracket('x [Bold]', 'Black', [500], 510),
      ],
      B: [],
    }),
    kerningPairs: [
      {
        left: { kind: 'glyph', glyph: 'A' },
        right: { kind: 'glyph', glyph: 'B' },
        value: -50,
      },
    ],
  } as FontData)
  const names = order.filter((name) => name.includes('bracket'))
  expect(names).toHaveLength(3)
  for (const name of names) {
    expect(name).toMatch(/^[A-Za-z_][A-Za-z0-9_.-]{0,62}$/)
  }
  expect(kerned).toEqual(['A', ...names].sort())
}, 180000)

it('takes limits of the axis for no limits', async () => {
  const fontData = makeFontData({
    A: [
      bracket('open', 'Light', [100], 110),
      bracket('closed', 'Light', [100, 900], 100),
    ],
  })
  const { widths } = await readExport('limits', fontData)
  expect(widths.A).toEqual([100, 175, 250, 325, 400, 475, 550, 625, 700])
}, 180000)
