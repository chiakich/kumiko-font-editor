import 'fake-indexeddb/auto'

import { expect, it, vi } from 'vitest'
import type { FontData, GlyphData, GlyphLayerData } from '@/domain'
import {
  exportCanonicalProjectAsBinary,
  exportCanonicalProjectAsVariableOtfs,
  exportCanonicalProjectInstanceAsBinary,
} from '@/lib/fontFormats/canonicalBinaryExport'
import {
  buildVariableFontWithFontToolsRuntime,
  compileWithFontToolsRuntime,
  getFontToolsRuntime,
} from '@/lib/openTypeFeatures/fontToolsPyodideRuntime'
import { shapeTextWithHarfBuzz } from '@/lib/openTypeFeatures/shapeTextWithHarfBuzz'
import { saveProjectDraft } from '@/lib/project/projectRepository'
import { importFea } from '../openTypeFeatures/openTypeFeatureTestHelpers'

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

const NAMES = ['a', 'b', 'x', 'y', 'a_b']

const makeLayer = (
  id: string,
  size: number,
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
      nodes: [
        [0, 0],
        [size, 0],
        [size, 500],
      ].map(([x, y], index) => ({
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
  metrics: { lsb: 0, rsb: 600 - size, width: 600 },
  ...extra,
})

const makeGlyph = (id: string): GlyphData => ({
  id,
  name: id,
  unicodes: id.length === 1 ? [id.charCodeAt(0).toString(16)] : [],
  activeLayerId: 'Light',
  layerOrder: ['Light', 'Bold'],
  layers: { Light: makeLayer('Light', 100), Bold: makeLayer('Bold', 200) },
})

const select = (name: string) =>
  name.startsWith('@')
    ? { kind: 'class' as const, classId: name.slice(1) }
    : { kind: 'glyph' as const, glyph: name }
const pairs = (text: string) =>
  text.split(', ').map((item) => {
    const [left, right, value] = item.split(' ')
    return { left: select(left), right: select(right), value: Number(value) }
  })

const makeFontData = (): FontData => ({
  glyphs: Object.fromEntries(
    ['.notdef', ...NAMES].map((id) => [id, makeGlyph(id)])
  ),
  glyphOrder: ['.notdef', ...NAMES],
  fontInfo: { familyName: 'Test', customData: {} },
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
    ],
    mappings: [],
  },
  sources: {
    Light: { id: 'Light', name: 'Light', location: { Weight: 0 } },
    Bold: { id: 'Bold', name: 'Bold', location: { Weight: 100 } },
  },
  kerningGroups: [
    { id: 'L', name: 'L', side: 'left', glyphs: ['a', 'b'] },
    { id: 'R', name: 'R', side: 'right', glyphs: ['x', 'y'] },
  ],
  unitsPerEm: 1000,
})

const withBracket = (fontData: FontData, id = 'alt') => {
  const { a } = fontData.glyphs
  a!.layers![id] = makeLayer('Light', 300, {
    id,
    type: 'bracket',
    bracketAxisRules: { Weight: { min: 60 } },
  })
  a!.layerOrder!.push(id)
  return fontData
}

const exportFont = async (
  id: string,
  fontData: FontData,
  withoutFeatures = false
) => {
  await saveProjectDraft({ id, title: id, lastModified: 1, fontData })
  const { fonts } = await exportCanonicalProjectAsVariableOtfs({
    projectId: id,
    withoutFeatures,
  })
  const [{ blob }] = fonts
  const { pyodide } = await getFontToolsRuntime()
  pyodide.FS.writeFile('/tmp/vf.otf', new Uint8Array(await blob.arrayBuffer()))
  return async (weight: number, text: string) => {
    const names = (
      pyodide.runPython(`
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
font = instantiateVariableFont(TTFont("/tmp/vf.otf"), {"wght": ${weight}})
font.save("/tmp/instance.otf")
" ".join(font.getGlyphOrder())
`) as string
    ).split(' ')
    const result = await shapeTextWithHarfBuzz(
      (pyodide.FS.readFile('/tmp/instance.otf') as Uint8Array).slice()
        .buffer as ArrayBuffer,
      text,
      { script: 'Latn' }
    )
    return (result.ok ? result.glyphs : []).map(
      ({ glyphId, xAdvance }) => `${names[glyphId]} ${xAdvance - 600}`
    )
  }
}

it('kerns each weight with the kerning of its masters', async () => {
  const shape = await exportFont('varying', {
    ...makeFontData(),
    openTypeFeatures: importFea('feature liga { sub a b by a_b; } liga;'),
    kerningPairs: pairs('@L @R -20, a x -5'),
    kerningPairsByMaster: { Bold: pairs('@L @R -60, b y -100') },
  })
  expect(await shape(0, 'ax')).toEqual(['a -5', 'x 0'])
  expect(await shape(0, 'by')).toEqual(['b -20', 'y 0'])
  // Bold has no exception for these two, so its groups count.
  expect(await shape(100, 'ax')).toEqual(['a -60', 'x 0'])
  expect(await shape(100, 'by')).toEqual(['b -100', 'y 0'])
  expect(await shape(50, 'by')).toEqual(['b -60', 'y 0'])
  expect(await shape(50, 'abx')).toEqual(['a_b 0', 'x 0'])
}, 180000)

it.each([
  ['alt', 'alt'],
  [
    '3F2A9C10-1B2C-4D5E-8F90-A1B2C3D4E5F6',
    '3F2A9C10-1B2C-4D5E-8F90-A1B2C3D4E5F6',
  ],
])(
  'kerns the bracket layer %s like its glyph',
  async (id, name) => {
    const shape = await exportFont(`bracket-${id}`, {
      ...withBracket(makeFontData(), id),
      kerningPairs: pairs('@L @R -20, a x -5'),
    })
    expect(await shape(0, 'ax')).toEqual(['a -5', 'x 0'])
    expect(await shape(100, 'ax')).toEqual([`a.bracket.${name} -5`, 'x 0'])
    expect(await shape(100, 'ay')).toEqual([`a.bracket.${name} -20`, 'y 0'])
  },
  180000
)

it('keeps bracket layers and kerning when the features are left out', async () => {
  const shape = await exportFont(
    'without-features',
    {
      ...withBracket(makeFontData()),
      openTypeFeatures: importFea('feature liga { sub a b by a_b; } liga;'),
      kerningPairs: pairs('a x -5'),
    },
    true
  )
  expect(await shape(0, 'abax')).toEqual(['a 0', 'b 0', 'a -5', 'x 0'])
  expect(await shape(100, 'ax')).toEqual(['a.bracket.alt -5', 'x 0'])
}, 180000)

it('keeps kerning that only one master has', async () => {
  const shape = await exportFont('one', {
    ...makeFontData(),
    kerningPairs: pairs('a x -30'),
    kerningPairsByMaster: { Bold: [] },
  })
  expect(await shape(0, 'ax')).toEqual(['a -30', 'x 0'])
  expect(await shape(100, 'ax')).toEqual(['a 0', 'x 0'])
}, 180000)

it('kerns glyphs with exceptions of both kinds in different masters', async () => {
  const shape = await exportFont('crossing', {
    ...makeFontData(),
    kerningPairs: pairs('a @R -30, @L @R -7'),
    kerningPairsByMaster: { Bold: pairs('@L x -20') },
  })
  expect(await shape(0, 'ax')).toEqual(['a -30', 'x 0'])
  expect(await shape(100, 'ax')).toEqual(['a -20', 'x 0'])
  expect(await shape(100, 'ay')).toEqual(['a 0', 'y 0'])
  expect(await shape(0, 'bx')).toEqual(['b -7', 'x 0'])
}, 180000)

it('keeps the vertical metrics in variable fonts', async () => {
  const fontData = makeFontData()
  fontData.glyphs.a!.unicodes = ['4E00']
  for (const layer of Object.values(fontData.glyphs.b!.layers!)) {
    layer.verticalMetrics = { height: 500, origin: 700 }
  }
  await exportFont('vertical', fontData)
  const { pyodide } = await getFontToolsRuntime()
  const read = (path: string) =>
    JSON.parse(
      pyodide.runPython(`
import json
font = TTFont("${path}")
json.dumps([font["vmtx"]["a"][0], font["vmtx"]["b"][0], font["VORG"]["a"], font["VORG"]["b"]])
`) as string
    )
  expect(read('/tmp/vf.otf')).toEqual([1000, 500, 880, 700])
})

it('merges masters of which only one has vertical metrics', async () => {
  const fontData = makeFontData()
  fontData.glyphs.b!.layers!.Light.verticalMetrics = { height: 700 }
  await exportFont('one-vertical', fontData)
  const { pyodide } = await getFontToolsRuntime()
  expect(
    pyodide.runPython('TTFont("/tmp/vf.otf")["vmtx"]["b"][0]') as number
  ).toBe(700)
})

it('names variable fonts and keeps the names of instances', async () => {
  const fontData = makeFontData()
  fontData.fontInfo = {
    familyName: '粉圓',
    copyright: 'Someone',
    localizedNames: { fontFamily: { 'zh-TW': '粉圓', en: '粉圓' } },
    customData: { openTypeOS2WinAscent: 1200, openTypeOS2WinDescent: 200 },
  }
  fontData.axes!.axes[0].minValue = 300
  fontData.axes!.axes[0].defaultValue = 300
  fontData.axes!.axes[0].maxValue = 700
  fontData.sources!.Light.location = { Weight: 300 }
  fontData.sources!.Bold.location = { Weight: 700 }
  fontData.exportInstances = [
    ['Light', 300],
    ['Regular', 400],
    ['Bold', 700],
  ].map(([styleName, Weight]) => ({
    id: String(styleName),
    name: String(styleName),
    styleName: String(styleName),
    location: { Weight: Number(Weight) },
    export: true,
  }))
  await exportFont('names', fontData)
  const { pyodide } = await getFontToolsRuntime()
  const info = JSON.parse(
    pyodide.runPython(`
import json
font = TTFont("/tmp/vf.otf")
name = lambda id: font["name"].getDebugName(id)
json.dumps({
  "names": [name(id) for id in (0, 1, 2, 4, 6, 16, 17)],
  "instances": [name(i.subfamilyNameID) for i in font["fvar"].instances],
  "axis": name(font["fvar"].axes[0].axisNameID),
  "weight": font["OS/2"].usWeightClass,
  "win": [font["OS/2"].usWinAscent, font["OS/2"].usWinDescent],
  "mvar": "MVAR" in font,
  "values": [
    [name(v.ValueNameID), v.Value, v.Flags]
    for v in font["STAT"].table.AxisValueArray.AxisValue
  ],
  "unnamed": name(font["STAT"].table.ElidedFallbackNameID),
})
`) as string
  )
  expect(info).toEqual({
    names: [
      'Someone',
      '粉圓 Light',
      'Regular',
      '粉圓 Light',
      'KumikoExport-Light',
      '粉圓',
      'Light',
    ],
    instances: ['Light', 'Regular', 'Bold'],
    axis: 'Weight',
    weight: 300,
    win: [1200, 200],
    mvar: false,
    values: [
      ['Light', 300, 0],
      ['Regular', 400, 2],
      ['Bold', 700, 0],
    ],
    unnamed: 'Regular',
  })
})

const readStyle = async (blob?: Blob) => {
  const { pyodide } = await getFontToolsRuntime()
  if (blob) {
    pyodide.FS.writeFile(
      '/tmp/vf.otf',
      new Uint8Array(await blob.arrayBuffer())
    )
  }
  return JSON.parse(
    pyodide.runPython(`
import json
font = TTFont("/tmp/vf.otf")
json.dumps([
  *[font["name"].getDebugName(id) for id in (1, 2, 4)],
  font["OS/2"].usWeightClass,
  font["OS/2"].achVendID,
])
`) as string
  )
}

it.each([
  ['Test Bold', 700, {}, ['Test', 'Bold', 'Test Bold', 700]],
  ['Test-Regular', 400, {}, ['Test', 'Regular', 'Test Regular', 400]],
  ['master.TestVF-Light', 0, {}, ['Test Light', 'Regular', 'Test Light', 300]],
  [
    'Test Condensed ExtraLight',
    0,
    {},
    ['Test Condensed ExtraLight', 'Regular', 'Test Condensed ExtraLight', 200],
  ],
  ['Light Master', 0, {}, ['Test', 'Regular', 'Test Regular', 400]],
  [
    'Semi Bold Condensed',
    600,
    {},
    ['Test Semi Bold Condensed', 'Regular', 'Test Semi Bold Condensed', 600],
  ],
  ['Master 1', 300, {}, ['Test Light', 'Regular', 'Test Light', 300]],
  ['Default', 0, {}, ['Test', 'Regular', 'Test Regular', 400]],
  [
    'Light',
    0,
    { openTypeOS2WeightClass: 250 },
    ['Test Light', 'Regular', 'Test Light', 250],
  ],
])(
  'names a variable font after its default master %s',
  async (name, defaultValue, customData, style) => {
    const fontData = makeFontData()
    fontData.fontInfo!.customData = customData
    fontData.axes!.axes[0].minValue = defaultValue
    fontData.axes!.axes[0].defaultValue = defaultValue
    fontData.axes!.axes[0].maxValue = 900
    fontData.sources!.Light = {
      id: 'Light',
      name,
      location: { Weight: defaultValue },
    }
    fontData.sources!.Bold.location = { Weight: 900 }
    await exportFont(`default-${name}`, fontData)
    expect((await readStyle()).slice(0, 4)).toEqual(style)
  }
)

it.each([false, true])(
  'lets the feature file replace the font info (compiled per master: %s)',
  async (isPerMaster) => {
    const fontData = makeFontData()
    const text = `table name { nameid 4 "Own name"; } name;
table OS/2 { Vendor "OWN "; WeightClass 850; } OS/2;`
    fontData.openTypeFeatures = importFea(text)
    if (isPerMaster) {
      fontData.kerningPairs = pairs('a x -10')
      fontData.kerningPairsByMaster = { Bold: pairs('a x -90') }
    }
    await exportFont(`tables-${isPerMaster}`, fontData)
    const [, , fullName, weight, vendor] = await readStyle()
    expect([fullName, weight, vendor]).toEqual(['Own name', 850, 'OWN '])
  }
)

it('reads weights through the mapping of the axis', async () => {
  const fontData = makeFontData()
  fontData.axes!.axes[0] = {
    ...fontData.axes!.axes[0],
    minValue: 300,
    defaultValue: 300,
    maxValue: 700,
    mapping: [
      [300, 50],
      [700, 150],
    ],
  }
  fontData.sources!.Light = {
    id: 'Light',
    name: 'Master 1',
    location: { Weight: 50 },
  }
  fontData.sources!.Bold.location = { Weight: 150 }
  fontData.exportInstances = [
    {
      id: 'text',
      name: 'Text',
      styleName: 'Text',
      location: { Weight: 100 },
      export: true,
    },
  ]
  await saveProjectDraft({
    id: 'mapped',
    title: 'mapped',
    lastModified: 1,
    fontData,
  })
  const input = { projectId: 'mapped', format: 'otf' } as const
  const instance = await exportCanonicalProjectInstanceAsBinary({
    ...input,
    instanceId: 'text',
  })
  expect((await readStyle(instance))[3]).toBe(500)
  const regular = await exportCanonicalProjectAsBinary(input)
  expect((await readStyle(regular)).slice(2, 4)).toEqual(['Test Light', 300])
})

it('builds axes that count in other units than the masters', async () => {
  const fontData = makeFontData()
  fontData.axes!.axes[0] = {
    ...fontData.axes!.axes[0],
    minValue: 300,
    defaultValue: 300,
    maxValue: 700,
    mapping: [
      [300, 60],
      [500, 90],
      [700, 180],
    ],
  }
  fontData.sources!.Light.location = { Weight: 60 }
  fontData.sources!.Bold.location = { Weight: 180 }
  fontData.kerningPairs = pairs('a x -20')
  fontData.kerningPairsByMaster = { Bold: pairs('a x -60') }
  fontData.exportInstances = [
    ['Light', 60],
    ['Medium', 90],
    ['Bold', 180],
  ].map(([name, Weight]) => ({
    id: `${name}`,
    name: `${name}`,
    styleName: `${name}`,
    location: { Weight: Number(Weight) },
    export: true,
  }))
  const shape = await exportFont('mapped-variable', fontData)
  expect(await shape(300, 'ax')).toEqual(['a -20', 'x 0'])
  expect(await shape(500, 'ax')).toEqual(['a -30', 'x 0'])
  expect(await shape(700, 'ax')).toEqual(['a -60', 'x 0'])

  const { pyodide } = await getFontToolsRuntime()
  const described = pyodide.runPython(`
import json
from fontTools.pens.boundsPen import BoundsPen
font = TTFont("/tmp/vf.otf")
name = font["name"].getDebugName
axis = font["fvar"].axes[0]
def width(weight):
    glyphs = instantiateVariableFont(TTFont("/tmp/vf.otf"), {"wght": weight}).getGlyphSet()
    pen = BoundsPen(glyphs)
    glyphs["a"].draw(pen)
    return pen.bounds[2]
json.dumps({
    "axis": [axis.minValue, axis.defaultValue, axis.maxValue],
    "instances": [[name(i.subfamilyNameID), i.coordinates["wght"]] for i in font["fvar"].instances],
    "widths": [width(300), width(500), width(700)],
})
`) as string
  expect(JSON.parse(described)).toEqual({
    axis: [300, 300, 700],
    instances: [
      ['Light', 300],
      ['Medium', 500],
      ['Bold', 700],
    ],
    widths: [100, 125, 200],
  })
}, 180000)

it('interpolates kerning where a source has only a layer', async () => {
  const fontData = makeFontData()
  const middle = 'mid · {50}'
  fontData.sources = {
    Light: { ...fontData.sources!.Light, ufoId: 'Light.ufo' },
    [middle]: {
      id: middle,
      name: middle,
      location: { Weight: 50 },
      ufoId: 'Light.ufo',
    },
    Bold: { ...fontData.sources!.Bold, ufoId: 'Bold.ufo' },
  }
  const { a } = fontData.glyphs
  a!.layers![middle] = makeLayer(middle, 300)
  a!.layerOrder!.push(middle)
  fontData.kerningPairs = pairs('a x -20')
  fontData.kerningPairsByMaster = {
    Bold: pairs('a x -60'),
    // Import reads the kerning of the UFO again for each layer.
    [middle]: pairs('a x -20'),
  }
  const shape = await exportFont('layer-source', fontData)
  expect(await shape(0, 'ax')).toEqual(['a -20', 'x 0'])
  expect(await shape(50, 'ax')).toEqual(['a -40', 'x 0'])
  expect(await shape(100, 'ax')).toEqual(['a -60', 'x 0'])
}, 180000)

it.each([
  [
    'reaches further than the axis',
    [300, 300, 700],
    [
      [100, 10],
      [500, 90],
      [900, 270],
    ],
    [50, 180],
  ],
  [
    'does not reach the ends of the axis',
    [290, 300, 710],
    [
      [300, 60],
      [500, 90],
      [700, 180],
    ],
    [60, 190],
  ],
] as const)(
  'builds an axis with a map that %s',
  async (_, [minValue, defaultValue, maxValue], mapping, [light, bold]) => {
    const fontData = makeFontData()
    fontData.axes!.axes[0] = {
      ...fontData.axes!.axes[0],
      minValue,
      defaultValue,
      maxValue,
      mapping: mapping.map(([user, design]) => [user, design]),
    }
    fontData.sources!.Light.location = { Weight: light }
    fontData.sources!.Bold.location = { Weight: bold }
    const at500 = -20 - (40 * (90 - light)) / (bold - light)
    fontData.kerningPairs = pairs('a x -20')
    fontData.kerningPairsByMaster = { Bold: pairs('a x -60') }
    const shape = await exportFont(`fitted-${minValue}`, fontData)
    expect(await shape(300, 'ax')).toEqual(['a -20', 'x 0'])
    expect(await shape(500, 'ax')).toEqual([`a ${Math.round(at500)}`, 'x 0'])
    expect(await shape(maxValue, 'ax')).toEqual(['a -60', 'x 0'])
    const { pyodide } = await getFontToolsRuntime()
    expect(
      pyodide.runPython(`
axis = TTFont("/tmp/vf.otf")["fvar"].axes[0]
"%g %g %g" % (axis.minValue, axis.defaultValue, axis.maxValue)
`)
    ).toBe(`${minValue} ${defaultValue} ${maxValue}`)
  }
)

it('keeps the axis value names of the feature file', async () => {
  const fontData = makeFontData()
  fontData.openTypeFeatures = importFea(
    'table STAT { ElidedFallbackName { name "Regular"; }; DesignAxis wght 0 { name "Weight"; }; AxisValue { location wght 0; name "Mine"; }; } STAT;'
  )
  fontData.kerningPairs = pairs('a x -10')
  fontData.kerningPairsByMaster = { Bold: pairs('a x -90') }
  fontData.exportInstances = [
    {
      id: 'i',
      name: 'Light',
      styleName: 'Light',
      location: { Weight: 0 },
      export: true,
    },
  ]
  await exportFont('own-stat', fontData)
  const { pyodide } = await getFontToolsRuntime()
  expect(
    pyodide.runPython(`
font = TTFont("/tmp/vf.otf")
" ".join(
  font["name"].getDebugName(value.ValueNameID)
  for value in font["STAT"].table.AxisValueArray.AxisValue
)
`)
  ).toBe('Mine')
})
