import 'fake-indexeddb/auto'

import { beforeAll, expect, it, vi } from 'vitest'
import type { FontData, GlyphData, GlyphLayerData } from '@/domain'
import { interpolateGlyphLayer } from '@/font/glyphInterpolation'
import { exportCanonicalProjectAsVariableOtfs } from '@/lib/fontFormats/canonicalBinaryExport'
import { interpolateKerningPairsAtLocation } from '@/lib/kerning/interpolateKerning'
import {
  buildVariableFontWithFontToolsRuntime,
  compileWithFontToolsRuntime,
  getFontToolsRuntime,
} from '@/lib/openTypeFeatures/fontToolsPyodideRuntime'
import { shapeTextWithHarfBuzz } from '@/lib/openTypeFeatures/shapeTextWithHarfBuzz'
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
    (await buildVariableFontWithFontToolsRuntime({ designspaceText, masters }))
      .fontBuffer,
}))

type Location = Record<string, number>

beforeAll(async () => {
  await getFontToolsRuntime()
}, 60_000)

// The font has whole numbers.
const TOLERANCE = 1

const SIZES = [100, 420, 180, 700, 560, 130]
const makeId = (index: number) => `m${index}`

const makeLayer = (index: number, glyph: number): GlyphLayerData => {
  const size = SIZES[(index + glyph) % SIZES.length]!
  const points = [
    [0, 0],
    [size, 0],
    [size + 40, 300 + size],
    [30, 500 - index * 20],
  ]
  return {
    id: makeId(index),
    name: makeId(index),
    type: 'master',
    associatedMasterId: makeId(index),
    paths: [
      {
        id: 'p',
        closed: true,
        nodes: points.map(([x, y], node) => ({
          id: `n${node}`,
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
    metrics: { lsb: 0, rsb: 60, width: size + 100 },
  }
}

const makeFontData = (
  axisNames: Array<[name: string, tag: string]>,
  places: Location[],
  // The masters that the glyph b does not have.
  missing: number[]
): FontData => {
  const makeGlyph = (id: string, at: number, without: number[]): GlyphData => {
    const layers = places.flatMap((_, index) =>
      without.includes(index) ? [] : [makeLayer(index, at)]
    )
    return {
      id,
      name: id,
      unicodes: id.length === 1 ? [`00${id.charCodeAt(0).toString(16)}`] : [],
      activeLayerId: 'm0',
      layerOrder: layers.map((layer) => layer.id),
      layers: Object.fromEntries(layers.map((layer) => [layer.id, layer])),
    }
  }
  const pair = (value: number) => ({
    id: 'ab',
    left: { kind: 'glyph' as const, glyph: 'a' },
    right: { kind: 'glyph' as const, glyph: 'b' },
    value,
  })
  return {
    glyphs: {
      '.notdef': makeGlyph('.notdef', 0, []),
      a: makeGlyph('a', 0, []),
      b: makeGlyph('b', 1, missing),
    },
    glyphOrder: ['.notdef', 'a', 'b'],
    fontInfo: { familyName: 'Test', customData: {} },
    axes: {
      axes: axisNames.map(([name, tag]) => ({
        name,
        label: name,
        tag,
        minValue: 0,
        defaultValue: 0,
        maxValue: 100,
      })),
      mappings: [],
    },
    sources: Object.fromEntries(
      places.map((location, index) => [
        makeId(index),
        { id: makeId(index), name: makeId(index), location },
      ])
    ),
    kerningPairs: [pair(-20)],
    kerningPairsByMaster: Object.fromEntries(
      places
        .slice(1)
        .map((_, index) => [makeId(index + 1), [pair(-SIZES[index]! / 2)]])
    ),
    unitsPerEm: 1000,
  }
}

const readFont = async (location: Location) => {
  const { pyodide } = await getFontToolsRuntime()
  const outlines = JSON.parse(
    pyodide.runPython(`
import json
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.pens.recordingPen import RecordingPen
font = instantiateVariableFont(TTFont("/tmp/preview.otf"), json.loads('${JSON.stringify(location)}'))
font.save("/tmp/preview-instance.otf")
glyphs = font.getGlyphSet()
def read(name):
    pen = RecordingPen()
    glyphs[name].draw(pen)
    return [glyphs[name].width] + [c for _, points in pen.value for p in points for c in p]
json.dumps([read("a"), read("b")])
`) as string
  ) as number[][]
  const instance = pyodide.FS.readFile(
    '/tmp/preview-instance.otf'
  ) as Uint8Array
  const shaped = await shapeTextWithHarfBuzz(
    instance.slice().buffer as ArrayBuffer,
    'ab',
    { script: 'Latn' }
  )
  if (!shaped.ok) throw new Error('Cannot shape the instance.')
  return {
    outlines,
    kerning: shaped.glyphs[0]!.xAdvance - outlines[0]![0]!,
  }
}

const readPreview = (fontData: FontData, location: Location) => ({
  outlines: ['a', 'b'].map((id) => {
    const { layer } = interpolateGlyphLayer({
      glyph: fontData.glyphs[id]!,
      axes: fontData.axes,
      sources: fontData.sources,
      location,
    })
    return [
      layer!.metrics.width,
      ...layer!.paths[0]!.nodes.flatMap(({ x, y }) => [x, y]),
    ]
  }),
  kerning: interpolateKerningPairsAtLocation(fontData, location)[0]!.value,
})

const cases: Array<{
  name: string
  fontData: FontData
  places: Location[]
}> = [
  {
    name: 'inner masters on two axes, which are not in the order of their names',
    fontData: makeFontData(
      [
        ['Width', 'wdth'],
        ['Weight', 'wght'],
      ],
      [
        {},
        { Weight: 100 },
        { Width: 100 },
        { Weight: 100, Width: 100 },
        { Weight: 40, Width: 80 },
        { Weight: 80, Width: 40 },
      ],
      []
    ),
    places: [
      { Weight: 60, Width: 60 },
      { Weight: 30, Width: 70 },
      { Weight: 85, Width: 65 },
      { Weight: 90, Width: 20 },
      { Weight: 40, Width: 80 },
    ],
  },
  {
    name: 'a glyph without layers at the end of an axis',
    fontData: makeFontData(
      [
        ['Weight', 'wght'],
        ['Width', 'wdth'],
      ],
      [{}, { Weight: 100 }, { Width: 100 }, { Width: 40 }],
      [2]
    ),
    places: [
      { Width: 20 },
      { Width: 55 },
      { Width: 90, Weight: 30 },
      { Width: 70, Weight: 80 },
      { Width: 100, Weight: 50 },
    ],
  },
  {
    name: 'no master at the end of the axis',
    fontData: makeFontData([['Weight', 'wght']], [{}, { Weight: 60 }], []),
    places: [30, 60, 62, 80, 100].map((Weight) => ({ Weight })),
  },
]

it.each(cases)(
  'shows what the exported font has: $name',
  async ({ name, fontData, places }) => {
    await saveProjectDraft({ id: name, title: name, lastModified: 1, fontData })
    const { fonts } = await exportCanonicalProjectAsVariableOtfs({
      projectId: name,
    })
    const { pyodide } = await getFontToolsRuntime()
    pyodide.FS.writeFile(
      '/tmp/preview.otf',
      new Uint8Array(await fonts[0]!.blob.arrayBuffer())
    )
    const tagOf = Object.fromEntries(
      fontData.axes!.axes.map((axis) => [axis.name, axis.tag])
    )
    for (const place of places) {
      const preview = readPreview(fontData, place)
      const font = await readFont(
        Object.fromEntries(
          Object.keys(tagOf).map((axis) => [tagOf[axis]!, place[axis] ?? 0])
        )
      )
      const wanted = [...font.outlines.flat(), font.kerning]
      const shown = [...preview.outlines.flat(), preview.kerning]
      expect(shown).toHaveLength(wanted.length)
      const largest = Math.max(
        ...shown.map((value, index) => Math.abs(value - wanted[index]!))
      )
      expect(largest, JSON.stringify(place)).toBeLessThanOrEqual(TOLERANCE)
    }
  },
  180_000
)
