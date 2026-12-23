import 'fake-indexeddb/auto'

import { listMasterIdsNear } from '@/font/glyphInterpolation'
import { beforeAll, expect, it, vi } from 'vitest'
import type { FontData, GlyphData, GlyphLayerData } from '@/domain'
import { exportCanonicalProjectAsVariableOtfs } from '@/lib/fontFormats/canonicalBinaryExport'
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

// Loading Python can take longer than a test may.
beforeAll(async () => {
  await getFontToolsRuntime()
}, 60_000)

const makeLayer = (
  id: string,
  points: number[][],
  width: number,
  extra: Partial<GlyphLayerData> = {}
): GlyphLayerData => ({
  id,
  name: id,
  type: 'master',
  associatedMasterId: id,
  paths: [
    {
      id: 'p',
      closed: true,
      nodes: points.map(([x, y], index) => ({
        id: `n${index}`,
        kind: 'oncurve' as const,
        segmentType: 'line' as const,
        x,
        y,
      })),
    },
  ],
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { lsb: 0, rsb: 0, width },
  ...extra,
})

const triangle = (size: number) => [
  [0, 0],
  [size, 0],
  [size, 500],
]
// Another number of points than the roman.
const slanted = (size: number) => [
  [0, 0],
  [size, 0],
  [size + 100, 500],
  [100, 500],
]

const makeGlyph = (
  id: string,
  layers: GlyphLayerData[],
  unicodes: string[]
): GlyphData => ({
  id,
  name: id,
  unicodes,
  activeLayerId: layers[0].id,
  layerOrder: layers.map((layer) => layer.id),
  layers: Object.fromEntries(layers.map((layer) => [layer.id, layer])),
})

const at = (Weight: number, Italic: number) => ({ Weight, Italic })
const named = (id: string, location: Record<string, number>) => ({
  id,
  name: id,
  location,
})
const pair = (value: number) => ({
  id: 'ab',
  left: { kind: 'glyph' as const, glyph: 'a' },
  right: { kind: 'glyph' as const, glyph: 'b' },
  value,
})

const makeFontData = (): FontData => {
  const romanLayers = [
    makeLayer('Light', triangle(100), 500),
    makeLayer('Bold', triangle(200), 600),
  ]
  const italicLayers = [
    makeLayer('Light Italic', slanted(100), 510),
    makeLayer('Bold Italic', slanted(200), 610),
  ]
  const glyphs = [
    makeGlyph('.notdef', romanLayers, []),
    makeGlyph(
      'a',
      [
        ...romanLayers,
        ...italicLayers,
        makeLayer('middle', slanted(190), 540, {
          type: 'brace',
          associatedMasterId: 'Light Italic',
          braceLocation: at(50, 1),
        }),
      ],
      ['0061']
    ),
    makeGlyph('b', [...romanLayers, ...italicLayers], ['0062']),
  ]
  const instance = (name: string, location: Record<string, number>) => ({
    ...named(name, location),
    styleName: name,
    export: true,
  })
  return {
    glyphOrder: glyphs.map(({ id }) => id),
    glyphs: Object.fromEntries(glyphs.map((glyph) => [glyph.id, glyph])),
    fontInfo: { familyName: 'Test' },
    axes: {
      axes: [
        {
          name: 'Weight',
          label: 'Weight',
          tag: 'wght',
          minValue: 0,
          defaultValue: 0,
          maxValue: 100,
        },
        {
          name: 'Italic',
          label: 'Italic',
          tag: 'ital',
          minValue: 0,
          defaultValue: 0,
          maxValue: 1,
          values: [0, 1],
        },
      ],
      mappings: [],
    },
    sources: {
      // As in a file that leaves out what is at the default.
      Light: named('Light', { Weight: 0 }),
      Bold: named('Bold', { Weight: 100 }),
      'Light Italic': named('Light Italic', at(0, 1)),
      'Bold Italic': named('Bold Italic', at(100, 1)),
    },
    exportInstances: [
      instance('Light', at(0, 0)),
      instance('Bold', at(100, 0)),
      instance('Light Italic', at(0, 1)),
      instance('Bold Italic', at(100, 1)),
    ],
  }
}

const exportFonts = async (projectId: string, fontData: FontData) => {
  await saveProjectDraft({
    id: projectId,
    title: 'Test',
    lastModified: 1,
    fontData,
  })
  return exportCanonicalProjectAsVariableOtfs({ projectId })
}

const describeFont = async (blob: Blob) => {
  const { pyodide } = await getFontToolsRuntime()
  pyodide.FS.writeFile(
    '/tmp/part.otf',
    new Uint8Array(await blob.arrayBuffer())
  )
  return JSON.parse(
    pyodide.runPython(`
import json
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.pens.recordingPen import RecordingPen

def middle(weight):
    font = instantiateVariableFont(TTFont("/tmp/part.otf"), {"wght": weight})
    font.save("/tmp/part-%d.otf" % weight)
    pen = RecordingPen()
    glyphs = font.getGlyphSet()
    glyphs["a"].draw(pen)
    return [glyphs["a"].width, max(p[0] for _, ps in pen.value for p in ps), len(pen.value)]

font = TTFont("/tmp/part.otf")
name = font["name"].getDebugName
stat = font["STAT"].table
json.dumps({
    "axes": [axis.axisTag for axis in font["fvar"].axes],
    "instances": [name(i.subfamilyNameID) for i in font["fvar"].instances],
    "stat": [[stat.DesignAxisRecord.Axis[v.AxisIndex].AxisTag, v.Value, name(v.ValueNameID), v.Flags]
             for v in (stat.AxisValueArray.AxisValue if stat.AxisValueArray else [])],
    "style": name(17) or name(2),
    "fullName": name(4),
    "postScriptName": name(6),
    "isItalic": bool(font["OS/2"].fsSelection & 1),
    "at": [middle(w) for w in (0, 50, 100)],
})
`) as string
  )
}

const advanceAt = async (weight: number) => {
  const { pyodide } = await getFontToolsRuntime()
  const font = pyodide.FS.readFile(`/tmp/part-${weight}.otf`) as Uint8Array
  const result = await shapeTextWithHarfBuzz(
    font.slice().buffer as ArrayBuffer,
    'ab',
    { script: 'Latn' }
  )
  return result.ok ? result.glyphs[0].xAdvance : null
}

it('makes a font for the roman and one for the italic', async () => {
  const { fonts, skippedNames } = await exportFonts('both', makeFontData())

  expect(skippedNames).toEqual([])
  expect(fonts.map(({ name }) => name)).toEqual(['', 'Italic'])
  expect(await describeFont(fonts[0].blob)).toEqual({
    axes: ['wght'],
    instances: ['Light', 'Bold'],
    stat: [
      ['wght', 0, 'Light', 0],
      ['wght', 100, 'Bold', 0],
      ['ital', 0, 'Regular', 2],
    ],
    style: 'Light',
    fullName: 'Test Light',
    postScriptName: 'Test-Light',
    isItalic: false,
    at: [
      [500, 100, 4],
      [550, 150, 4],
      [600, 200, 4],
    ],
  })
  expect(await describeFont(fonts[1].blob)).toEqual({
    axes: ['wght'],
    instances: ['Light Italic', 'Bold Italic'],
    stat: [
      ['wght', 0, 'Light', 0],
      ['wght', 100, 'Bold', 0],
      ['ital', 1, 'Italic', 0],
    ],
    style: 'Light Italic',
    fullName: 'Test Light Italic',
    postScriptName: 'Test-LightItalic',
    isItalic: true,
    at: [
      [510, 200, 5],
      [540, 290, 5],
      [610, 300, 5],
    ],
  })
})

it('kerns the italic with pairs of its own', async () => {
  const kern = (
    light: number,
    bold: number,
    lightItalic: number,
    boldItalic: number
  ) => ({
    ...makeFontData(),
    kerningPairs: [pair(light)],
    kerningPairsByMaster: {
      Bold: [pair(bold)],
      'Light Italic': [pair(lightItalic)],
      'Bold Italic': [pair(boldItalic)],
    },
  })
  const listAdvances = async (id: string, fontData: FontData) => {
    const { fonts } = await exportFonts(id, fontData)
    const result = []
    for (const { blob } of fonts) {
      await describeFont(blob)
      result.push([await advanceAt(0), await advanceAt(100)])
    }
    return result
  }
  expect(await listAdvances('same', kern(-50, -50, -90, -90))).toEqual([
    [450, 550],
    [420, 520],
  ])
  expect(await listAdvances('varying', kern(-50, -50, -90, -10))).toEqual([
    [450, 550],
    [420, 600],
  ])
})

it('swaps a glyph only in the font that its rule is for', async () => {
  const fontData = makeFontData()
  const { a } = fontData.glyphs
  for (const id of ['Light Italic', 'Bold Italic']) {
    a.layers![`${id} bracket`] = makeLayer(`${id} bracket`, slanted(50), 700, {
      type: 'bracket',
      associatedMasterId: id,
      bracketAxisRules: { Weight: { min: 60 }, Italic: { min: 1 } },
    })
  }
  const { fonts } = await exportFonts('bracket', fontData)
  const widths = []
  for (const { blob } of fonts) {
    await describeFont(blob)
    widths.push([await advanceAt(0), await advanceAt(100)])
  }
  expect(widths).toEqual([
    [500, 600],
    [510, 700],
  ])
})

it('keeps the bracket layers of the roman out of the italic', async () => {
  const fontData = makeFontData()
  const { a } = fontData.glyphs
  for (const id of ['Light', 'Bold']) {
    a.layers![`${id} bracket`] = makeLayer(`${id} bracket`, triangle(50), 700, {
      type: 'bracket',
      associatedMasterId: id,
      bracketAxisRules: { Weight: { min: 60 } },
    })
  }
  const { fonts } = await exportFonts('roman-bracket', fontData)
  const widths = []
  for (const { blob } of fonts) {
    await describeFont(blob)
    widths.push(await advanceAt(100))
  }
  expect(widths).toEqual([700, 610])
})

it('swaps a glyph from another style with the drawing of that style', async () => {
  const fontData = makeFontData()
  fontData.axes!.axes[1] = {
    ...fontData.axes!.axes[1],
    minValue: -1,
    values: [-1, 0, 1],
  }
  fontData.sources = {
    ...fontData.sources,
    'Light Back': named('Light Back', at(0, -1)),
    'Bold Back': named('Bold Back', at(100, -1)),
  }
  const { a } = fontData.glyphs
  for (const [id, width] of [
    ['Light', 700],
    ['Bold', 700],
    ['Light Italic', 720],
    ['Bold Italic', 720],
  ] as const) {
    a.layers![`${id} bracket`] = makeLayer(
      `${id} bracket`,
      triangle(50),
      width,
      {
        type: 'bracket',
        associatedMasterId: id,
        bracketAxisRules: { Weight: { min: 60 } },
      }
    )
  }
  const { fonts } = await exportFonts('nearest-bracket', fontData)
  const widths = []
  for (const { blob } of fonts) {
    await describeFont(blob)
    widths.push(await advanceAt(100))
  }
  expect(widths).toEqual([700, 720, 700])
})

it('compares discrete axes that have different units', () => {
  const { glyphs, axes } = makeFontData()
  const [, italic] = axes!.axes
  const optical = { ...italic, name: 'Optical', tag: 'opsz' }
  const layer = glyphs.a.layers!.Light
  const source = (id: string, Italic: number, Optical: number) => ({
    id,
    name: id,
    location: { Italic, Optical },
  })
  const near = (Italic: number, Optical: number) =>
    listMasterIdsNear(
      {
        ...glyphs.a,
        layers: {
          roman72: { ...layer, id: 'roman72', associatedMasterId: 'roman72' },
          italic8: { ...layer, id: 'italic8', associatedMasterId: 'italic8' },
        },
      },
      {
        axes: {
          axes: [
            italic,
            {
              ...optical,
              minValue: 8,
              defaultValue: 8,
              maxValue: 72,
              values: [8, 72],
            },
          ],
        },
        sources: {
          italic8: source('italic8', 1, 8),
          roman8: source('roman8', 0, 8),
          roman72: source('roman72', 0, 72),
          italic72: source('italic72', 1, 72),
        },
      },
      { Italic, Optical }
    )
  expect(near(0, 8)).toEqual(['roman72'])
  expect(near(1, 72)).toEqual(['italic8'])
})

it('gives styles with Chinese names different PostScript names', async () => {
  const fontData = makeFontData()
  const [roman, , italic] = fontData.exportInstances!
  const { fonts } = await exportFonts('chinese', {
    ...fontData,
    exportInstances: [
      { ...roman, name: 'W3', styleName: 'W3' },
      { ...italic, name: 'W3 斜體', styleName: 'W3 斜體' },
    ],
  })
  const names = []
  for (const { blob } of fonts) {
    const { fullName, postScriptName } = await describeFont(blob)
    names.push([fullName, postScriptName])
  }
  expect(names).toEqual([
    ['Test W3', 'Test-W3'],
    ['Test W3 斜體', 'Test-W3Italic'],
  ])
})

it('names an italic after the weight of its master', async () => {
  const fontData = makeFontData()
  const [roman] = fontData.exportInstances!
  const { fonts } = await exportFonts('italic-weight', {
    ...fontData,
    fontInfo: {
      ...fontData.fontInfo,
      customData: { openTypeOS2WeightClass: 400 },
    },
    sources: Object.fromEntries(
      Object.values(fontData.sources!).map((source, index) => [
        source.id,
        { ...source, name: `Master ${index + 1}` },
      ])
    ),
    exportInstances: [{ ...roman, name: 'Book', styleName: 'Book' }],
  })
  const names = []
  for (const { blob } of fonts) {
    names.push((await describeFont(blob)).fullName)
  }
  expect(names).toEqual(['Test Book', 'Test Italic'])
})

it('names an italic without a name', async () => {
  const fontData = makeFontData()
  const { fonts } = await exportFonts('italic-name', {
    ...fontData,
    sources: Object.fromEntries(
      Object.values(fontData.sources!).map((source, index) => [
        source.id,
        { ...source, name: `Master ${index + 1}` },
      ])
    ),
    exportInstances: [],
  })
  const names = []
  for (const { blob } of fonts) {
    names.push((await describeFont(blob)).fullName)
  }
  expect(names).toEqual(['Test Regular', 'Test Italic'])
})

it('makes fonts from masters without names and an axis with a map', async () => {
  const fontData = makeFontData()
  const [weight, italic] = fontData.axes!.axes
  const { fonts } = await exportFonts('unnamed', {
    ...fontData,
    axes: {
      ...fontData.axes!,
      // The value 0.5 is not in the map.
      axes: [
        weight,
        {
          ...italic,
          values: [0, 0.5, 1],
          mapping: [
            [0, 0],
            [1, 1],
          ],
        },
      ],
    },
    sources: Object.fromEntries(
      Object.values(fontData.sources!).map((source, index) => [
        source.id,
        {
          ...source,
          name: `Master ${index + 1}`,
          location: {
            ...source.location,
            Italic: source.location.Italic ? 0.5 : 0,
          },
        },
      ])
    ),
    exportInstances: [],
  })
  const described = []
  for (const { name, blob } of fonts) {
    const { axes, fullName, postScriptName, at } = await describeFont(blob)
    described.push([name, axes, fullName, postScriptName, at[2]])
  }
  expect(described).toEqual([
    ['', ['wght'], 'Test Regular', 'Test-Regular', [600, 200, 4]],
    [
      'Italic 0.5',
      ['wght'],
      'Test Regular ital0.5',
      'Test-Regularital0.5',
      [610, 300, 5],
    ],
  ])
})

it('takes a glyph that a style does not draw from the nearest one', async () => {
  const fontData = makeFontData()
  fontData.axes!.axes[1] = {
    ...fontData.axes!.axes[1],
    minValue: -1,
    values: [-1, 0, 1],
  }
  fontData.sources = {
    ...fontData.sources,
    'Light Back': named('Light Back', at(0, -1)),
    'Bold Back': named('Bold Back', at(100, -1)),
  }
  const { fonts } = await exportFonts('nearest', fontData)
  const ats = []
  for (const { blob } of fonts) {
    ats.push((await describeFont(blob)).at[2])
  }
  expect(ats).toEqual([
    [600, 200, 4],
    [610, 300, 5],
    [600, 200, 4],
  ])
})

it('says which styles cannot vary', async () => {
  const fontData = makeFontData()
  delete fontData.sources!['Bold Italic']
  const { fonts, skippedNames } = await exportFonts('single', fontData)
  expect(fonts.map(({ name }) => name)).toEqual([''])
  expect(skippedNames).toEqual(['Italic'])

  delete fontData.sources!['Light Italic']
  expect((await exportFonts('none', fontData)).skippedNames).toEqual(['Italic'])
})
