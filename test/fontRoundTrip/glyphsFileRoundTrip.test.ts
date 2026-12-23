import 'fake-indexeddb/auto'

import { renameAxisKeys } from '@/font/renameAxes'
import { expect, it } from 'vitest'
import type { FontData } from '@/domain'
import { importGlyphsFile } from '@/lib/fontFormats/adapters/glyphs'
import {
  createCanonicalGlyphsPackageData,
  serializeCanonicalGlyphsProjectToBlob,
} from '@/lib/fontFormats/canonicalGlyphsExport'
import type { GlyphsDocument } from '@/lib/fontFormats/glyphsDocument'
import { parseOpenStep } from '@/lib/fontFormats/openstepParser'
import { generateFea } from '@/lib/openTypeFeatures'
import { setFeatureTagEnabled } from '@/features/common/openTypeFeatures/utils/featureEnablement'
import { buildKumikoUfoExportManifest } from '@/lib/github/sync/ufoExportManifest'
import {
  loadKumikoProjectRecord,
  saveKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import { saveProjectDraft } from '@/lib/project/projectRepository'

const glyph = (name: string, fields: string, layers = ['m-1', 'm-2']) =>
  `{ glyphname = ${name}; ${fields} layers = ( ${layers
    .map((id) => `{ layerId = "${id}"; width = 600; }`)
    .join(', ')} ); }`

const FEATURES = {
  2: 'features = ( { name = liga; code = "sub A B by AB;\\n"; }, { disabled = 1; name = ss01; code = "sub A by B;\\n"; } );',
  3: 'features = ( { code = "sub A B by AB;\\n"; tag = liga; }, { code = "sub A by B;\\n"; disabled = 1; tag = ss01; } );',
}

const FILES = {
  2: `{
.appVersion = "1361";
date = "2015-06-08 08:53:00 +0000";
familyName = "Test Sans";
${FEATURES[2]}
fontMaster = (
{ ascender = 800; descender = -200; id = "m-1"; weightValue = 17; },
{ ascender = 800; descender = -200; id = "m-2"; weightValue = 90; }
);
glyphs = (
${[
  glyph('A', 'leftKerningGroup = O; rightKerningGroup = A; unicode = 0041;'),
  glyph('B', 'rightKerningGroup = A; unicode = "0042,0392";'),
  glyph('AB', ''),
  glyph('one', 'unicode = 4E00;'),
  glyph('ping', 'unicode = 5E73;'),
  glyph('dao', 'unicode = 5200;'),
].join(',\n')}
);
kerning = {
"m-1" = { "@MMK_L_A" = { "@MMK_R_O" = -30; one = 5; }; one = { "@MMK_R_O" = -12; }; };
"m-2" = { "@MMK_L_A" = { "@MMK_R_O" = -60; }; };
};
unitsPerEm = 1000;
versionMajor = 2;
versionMinor = 5;
}`,
  3: `{
.appVersion = "3039";
.formatVersion = 3;
axes = ( { name = Weight; tag = wght; } );
date = "2015-06-08 08:53:00 +0000";
familyName = "Test Sans";
${FEATURES[3]}
fontMaster = (
{ axesValues = ( 17 ); id = "m-1"; metricValues = ( { pos = 800; }, { pos = 700; }, { pos = 470; }, { over = -10; }, { pos = -200; } ); name = Light; },
{ axesValues = ( 90 ); id = "m-2"; metricValues = ( { pos = 810; }, { pos = 700; }, { pos = 470; }, {}, { pos = -210; } ); name = Bold; }
);
glyphs = (
${[
  glyph('A', 'kernLeft = O; kernRight = A; unicode = 65;'),
  glyph('B', 'kernRight = A; unicode = (66,914);'),
  glyph('AB', ''),
  glyph('one', 'unicode = 19968;'),
  glyph('ping', 'unicode = 24179;'),
  glyph('dao', 'unicode = 20992;'),
].join(',\n')}
);
kerningLTR = {
"m-1" = { "@MMK_L_A" = { "@MMK_R_O" = -30; one = 5; }; one = { "@MMK_R_O" = -12; }; };
"m-2" = { "@MMK_L_A" = { "@MMK_R_O" = -60; }; };
};
metrics = ( { type = ascender; }, { type = "cap height"; }, { type = "x-height"; }, { type = baseline; }, { type = descender; } );
settings = { disablesAutomaticAlignment = 1; };
stems = ( { horizontal = 1; name = "h stem"; } );
unitsPerEm = 1000;
versionMajor = 2;
versionMinor = 5;
}`,
}

const read = (text: string) => importGlyphsFile(new File([text], 'T.glyphs'))
const parse = (text: string) => parseOpenStep(text) as GlyphsDocument

const save = async (
  text: string,
  id: string,
  edit = (fontData: FontData) => fontData,
  isFullyRead = true
) => {
  const project = await read(text)
  const { glyphs } = project.projectSourceData
  await saveProjectDraft({
    id,
    title: id,
    lastModified: 1,
    ...project,
    projectSourceData: { glyphs: { ...glyphs, isFullyRead } },
    fontData: edit(project.fontData),
  })
}
// As a project from before the importer read all of the file.
const saveOld = (
  text: string,
  id: string,
  edit?: (fontData: FontData) => FontData
) => save(text, id, edit, false)
const exportAs = async (projectId: string, formatVersion: 2 | 3) =>
  (
    await serializeCanonicalGlyphsProjectToBlob({ projectId, formatVersion })
  ).blob.text()

it.each([2, 3] as const)('reads a Glyphs %i file', async (version) => {
  const { fontData } = await read(FILES[version])
  expect(
    Object.values(fontData.glyphs).map(({ id, unicodes }) => [id, unicodes])
  ).toEqual([
    ['A', ['0041']],
    ['B', ['0042', '0392']],
    ['AB', []],
    ['one', ['4E00']],
    ['ping', ['5E73']],
    ['dao', ['5200']],
  ])
  expect(Object.values(fontData.sources!).map((s) => s.location)).toEqual([
    { Weight: 17 },
    { Weight: 90 },
  ])
  expect(fontData.lineMetricsHorizontalLayout).toMatchObject({
    ascender: { value: 800 },
    descender: { value: -200 },
  })
  expect(fontData.kerningGroups).toEqual([
    { id: 'public.kern1.A', side: 'left', name: 'A', glyphs: ['A', 'B'] },
    { id: 'public.kern2.O', side: 'right', name: 'O', glyphs: ['A'] },
  ])
  const A = { kind: 'class', classId: 'public.kern1.A' }
  const O = { kind: 'class', classId: 'public.kern2.O' }
  const one = { kind: 'glyph', glyph: 'one' }
  expect(fontData.kerningPairs).toMatchObject([
    { left: A, right: O, value: -30 },
    { left: A, right: one, value: 5 },
    { left: one, right: O, value: -12 },
  ])
  expect(fontData.kerningPairsByMaster).toMatchObject({
    'm-2': [{ left: A, right: O, value: -60 }],
  })
})

it.each([2, 3] as const)('writes back a Glyphs %i file', async (version) => {
  const id = `same-${version}`
  await save(FILES[version], id)
  const text = await exportAs(id, version)
  const { glyphs, ...font } = parse(FILES[version])
  const { glyphs: newGlyphs, ...newFont } = parse(text)
  expect(newFont).toEqual({
    customParameters: [],
    classes: [],
    featurePrefixes: [],
    instances: [],
    ...font,
  })
  const pick = ({ glyphname, unicode, ...rest }: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries({ glyphname, unicode, ...rest }).filter(
        ([key]) => !['layers', 'export'].includes(key)
      )
    )
  const hex = (value: unknown) =>
    typeof value === 'number' ? `${value}` : value
  const normalize = (items: typeof glyphs) =>
    items!
      .map(pick)
      .map((item) =>
        version === 2 ? { ...item, unicode: hex(item.unicode) } : item
      )
  expect(normalize(newGlyphs)).toEqual(normalize(glyphs))

  const [before, after] = [await read(FILES[version]), await read(text)]
  expect(after.fontData.kerningPairs).toEqual(before.fontData.kerningPairs)
  expect(after.fontData.kerningGroups).toEqual(before.fontData.kerningGroups)
})

it('writes kerning, code points and features for the other version', async () => {
  await save(FILES[2], 'convert')
  const text = await exportAs('convert', 3)
  const document = parse(text)
  expect(document.kerningLTR).toEqual(parse(FILES[3]).kerningLTR)
  expect(document.kerning).toBeUndefined()
  expect(document.features).toEqual(parse(FILES[3]).features)
  expect(document.glyphs?.slice(0, 2)).toMatchObject([
    { unicode: 65, kernLeft: 'O', kernRight: 'A' },
    { unicode: [66, 914], kernRight: 'A' },
  ])
  expect(text).not.toContain('KerningGroup')
})

it('writes edited kerning and features', async () => {
  await save(FILES[3], 'edited', (fontData) => ({
    ...fontData,
    kerningGroups: [
      { id: 'g', side: 'left', name: '@New group', glyphs: ['one'] },
    ],
    kerningPairs: [
      {
        left: { kind: 'class', classId: 'g' },
        right: { kind: 'glyph', glyph: 'A' },
        value: -7,
      },
    ],
    kerningPairsByMaster: { 'm-2': [] },
    openTypeFeatures: setFeatureTagEnabled(
      {
        ...fontData.openTypeFeatures!,
        lookups: fontData.openTypeFeatures!.lookups.map((lookup) => ({
          ...lookup,
          rules: lookup.rules.map((rule) =>
            rule.kind === 'ligatureSubstitution'
              ? {
                  ...rule,
                  components: [...rule.components].reverse(),
                }
              : rule
          ),
        })),
      },
      'liga',
      false
    ),
  }))
  const document = parse(await exportAs('edited', 3))
  expect(document.kerningLTR).toEqual({
    'm-1': { '@MMK_L_New group': { A: -7 } },
  })
  expect(document.glyphs?.[0]).not.toHaveProperty('kernRight')
  expect(document.glyphs?.[3]).toMatchObject({ kernRight: 'New group' })
  const features = document.features as Record<string, unknown>[]
  expect(features.map(({ tag, disabled }) => [tag, disabled])).toEqual([
    ['liga', 1],
    ['ss01', 1],
  ])
  const code = [...(document.featurePrefixes as typeof features), ...features]
  expect(code.map((item) => item.code).join('\n')).toContain('sub B A by AB;')

  const { files } = await createCanonicalGlyphsPackageData({
    projectId: 'edited',
  })
  const info = parse(files['fontinfo.plist'])
  expect(info.kerningLTR).toEqual(document.kerningLTR)
  expect(info.features).toEqual(document.features)
})

it('writes features made in the editor that read the same again', async () => {
  const text = FILES[3].replace(FEATURES[3], '')
  const { fontData } = await read(FILES[3])
  const openTypeFeatures = {
    ...fontData.openTypeFeatures!,
    rawFeatureSnippets: undefined,
    sourceSections: [],
  }
  await save(text, 'made', (empty) => ({ ...empty, openTypeFeatures }))
  const again = await read(await exportAs('made', 3))
  const rules = (state: typeof openTypeFeatures) =>
    generateFea(state)
      .text.split('\n')
      .filter((line) => /\b(sub|pos)\b/.test(line))
  expect(rules(again.fontData.openTypeFeatures!)).toEqual(
    rules(openTypeFeatures)
  )
})

const PLACES = {
  2: ['name = "Light {50}"; ', 'name = "Bold [60]"; ', 'name = "Old ]30]"; '],
  3: [
    'attributes = { coordinates = ( 50 ); }; name = a; ',
    'attributes = { axisRules = ( { min = 60; } ); }; name = b; ',
    'attributes = { axisRules = ( { max = 30; } ); }; name = c; ',
  ],
}

it.each([2, 3] as const)(
  'keeps the special layers of a Glyphs %i file in both versions',
  async (version) => {
    const extra = PLACES[version].map(
      (fields, index) =>
        `{ associatedMasterId = "m-1"; ${fields}layerId = "x${index}"; width = 610; }`
    )
    const text = FILES[version].replace(
      '{ layerId = "m-2"; width = 600; }',
      (master) => [master, ...extra].join(', ')
    )
    const expected = [
      ['x0', 'brace', { Weight: 50 }, null],
      ['x1', 'bracket', null, { Weight: { min: 60 } }],
      ['x2', 'bracket', null, { Weight: { max: 30 } }],
    ]
    const places = async (file: string) =>
      Object.values((await read(file)).fontData.glyphs.A.layers!)
        .filter(({ type }) => type !== 'master')
        .map((layer) => [
          layer.id,
          layer.type,
          layer.braceLocation,
          layer.bracketAxisRules,
        ])
    expect(await places(text)).toEqual(expected)
    await save(text, `places-${version}`)
    for (const target of [2, 3] as const) {
      expect(await places(await exportAs(`places-${version}`, target))).toEqual(
        expected
      )
    }
  }
)

it.each([
  [2, 3],
  [3, 2],
] as const)('converts the masters of a Glyphs %i file', async (from, to) => {
  await save(FILES[from], `masters-${from}`)
  const text = await exportAs(`masters-${from}`, to)
  const [before, after] = [await read(FILES[from]), await read(text)]
  const summary = ({ fontData }: typeof before) => ({
    axes: fontData.axes,
    sources: Object.values(fontData.sources!).map(({ id, location }) => [
      id,
      location,
    ]),
    kerning: [fontData.kerningPairs, fontData.kerningPairsByMaster],
  })
  expect(summary(after)).toEqual(summary(before))
  const [first] = parse(text).fontMaster!
  expect(Object.keys(first)).not.toContain(
    to === 3 ? 'weightValue' : 'axesValues'
  )
})

it('writes masters that were added, renamed or removed', async () => {
  await save(FILES[3], 'changed', (fontData) => {
    const [light, bold] = Object.values(fontData.sources!)
    return {
      ...fontData,
      sources: {
        [light.id]: { ...light, name: 'Thin' },
        new: { ...bold, id: 'new', name: 'Black', location: { Weight: 120 } },
      },
    }
  })
  const masters = parse(await exportAs('changed', 3)).fontMaster!
  expect(
    masters.map(({ id, name, axesValues }) => [id, name, axesValues])
  ).toEqual([
    ['m-1', 'Thin', [17]],
    ['new', 'Black', [120]],
  ])
  expect(masters[1].metricValues).toHaveLength(5)
})

const metrics = (ascender: number, descender: number) => ({
  ascender: { value: ascender },
  descender: { value: descender },
})
const layer = (id: string, width: number) => ({
  id,
  name: id,
  type: 'master' as const,
  associatedMasterId: id,
  paths: [],
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { width, lsb: 0, rsb: 0 },
})
const saveOther = (
  id: string,
  fontData: Partial<FontData>,
  layerIds: string[]
) =>
  saveProjectDraft({
    id,
    title: id,
    lastModified: 1,
    fontData: {
      glyphs: {
        A: {
          id: 'A',
          name: 'A',
          unicodes: ['0041'],
          activeLayerId: layerIds[0],
          layerOrder: layerIds,
          layers: Object.fromEntries(
            layerIds.map((key, index) => [key, layer(key, 500 + index)])
          ),
        },
      },
      unitsPerEm: 1000,
      ...fontData,
    } as FontData,
    projectMetadata: { familyName: 'Other' },
    projectSourceFormat: null,
  } as unknown as Parameters<typeof saveProjectDraft>[0])

it.each([2, 3] as const)(
  'writes one master for a font without any in version %i',
  async (version) => {
    await saveOther(`blank-${version}`, {}, ['public.default'])
    const text = await exportAs(`blank-${version}`, version)
    const { fontData } = await read(text)
    expect(Object.keys(fontData.sources!)).toHaveLength(1)
    expect(fontData.lineMetricsHorizontalLayout).toMatchObject(
      metrics(800, -200)
    )
    const [masterId] = Object.keys(fontData.sources!)
    expect(fontData.glyphs.A.layers![masterId]).toMatchObject({
      type: 'master',
      metrics: { width: 500 },
    })
  }
)

it.each([2, 3] as const)(
  'writes the masters of a designspace in version %i',
  async (version) => {
    const axes = [
      {
        name: 'Weight',
        label: 'Weight',
        tag: 'wght',
        minValue: 100,
        defaultValue: 400,
        maxValue: 900,
        mapping: [
          [100, 20],
          [400, 80],
          [900, 200],
        ] as [number, number][],
      },
      {
        name: 'Slant',
        label: 'Slant',
        tag: 'slnt',
        minValue: -10,
        defaultValue: 0,
        maxValue: 0,
      },
    ]
    const source = (id: string, location: Record<string, number>) => ({
      id,
      name: id,
      location,
      lineMetricsHorizontalLayout: metrics(850, -150),
    })
    await saveOther(
      `ds-${version}`,
      {
        axes: { axes, mappings: [] },
        sources: {
          Thin: source('Thin', { Weight: 20, Slant: 0 }),
          Regular: source('Regular', { Weight: 80 }),
          Italic: source('Italic', { Weight: 80, Slant: -10 }),
        },
        exportInstances: [
          {
            id: 'i',
            name: 'Other Bold',
            styleName: 'Bold',
            location: { Weight: 160 },
            weightClass: 700,
            export: true,
          },
        ],
      },
      ['Thin', 'Regular', 'Italic']
    )
    const text = await exportAs(`ds-${version}`, version)
    const { fontData } = await read(text)
    // The default master comes first, as Glyphs has no other way to say it.
    expect(
      Object.values(fontData.sources!).map(({ id, location }) => [id, location])
    ).toEqual([
      ['Regular', { Weight: 80, Slant: 0 }],
      ['Thin', { Weight: 20, Slant: 0 }],
      ['Italic', { Weight: 80, Slant: -10 }],
    ])
    expect(fontData.axes!.axes.map(({ tag }) => tag)).toEqual(['wght', 'slnt'])
    expect(fontData.lineMetricsHorizontalLayout).toMatchObject(
      metrics(850, -150)
    )
    expect(fontData.glyphs.A.layers!.Thin.metrics.width).toBe(500)

    const document = parse(text)
    expect(document.fontMaster![1].customParameters).toEqual([
      {
        name: 'Axis Location',
        value: [
          { Axis: 'Weight', Location: 100 },
          { Axis: 'Slant', Location: 0 },
        ],
      },
    ])
    const customParameters = [
      {
        name: 'Axis Location',
        value: [
          { Axis: 'Weight', Location: 733.33 },
          { Axis: 'Slant', Location: 0 },
        ],
      },
    ]
    expect(document.instances).toEqual([
      version === 3
        ? {
            axesValues: [160, 0],
            customParameters,
            name: 'Bold',
            weightClass: 700,
          }
        : {
            customParameters,
            interpolationWeight: 160,
            interpolationWidth: 0,
            name: 'Bold',
            weightClass: 'Bold',
          },
    ])
    expect(fontData.axes!.axes[0]).toMatchObject({
      minValue: 100,
      defaultValue: 400,
      maxValue: 400,
      mapping: [
        [100, 20],
        [400, 80],
        [733.33, 160],
      ],
    })
  }
)

it('reads octal escapes and keys that are numbers', async () => {
  expect(
    parse(
      '{ code = "sub a by b;\\012sub c by d;\\0121"; value = { 400 = 80; 1.0 = 2; }; }'
    )
  ).toEqual({
    code: 'sub a by b;\nsub c by d;\n1',
    value: { 400: 80, '1.0': 2 },
  })

  const mapping =
    'customParameters = ( { name = "Axis Mappings"; value = { wght = { 400 = 80; }; }; } );'
  const text = FILES[2]
    .replaceAll('\\n', '\\012')
    .replace('unitsPerEm', `${mapping}\nunitsPerEm`)
  await save(text, 'octal')
  const document = parse(await exportAs('octal', 2))
  expect(document.features).toEqual(parse(FILES[2]).features)
  expect(document.customParameters).toEqual([
    { name: 'Axis Mappings', value: { wght: { 400: 80 } } },
  ])
})

const INFO = {
  2: `copyright = "(c) Test"; designer = "A, B"; manufacturerURL = "https://example.com";
customParameters = ( { name = license; value = OFL; }, { name = vendorID; value = TEST; }, { name = fsType; value = ( 1 ); } );`,
  3: `properties = (
{ key = copyrights; values = ( { language = DEU; value = "(c) Prüfung"; }, { language = dflt; value = "(c) Test"; } ); },
{ key = designers; values = ( { language = dflt; value = "A, B"; } ); },
{ key = manufacturerURL; value = "https://example.com"; },
{ key = licenses; values = ( { language = ENG; value = OFL; } ); },
{ key = vendorID; value = TEST; } );`,
}
const INFO_TEXTS = {
  familyName: 'Test Sans',
  copyright: '(c) Test',
  designer: 'A, B',
  manufacturerURL: 'https://example.com',
  licenseDescription: 'OFL',
  vendorID: 'TEST',
  versionMajor: 2,
  versionMinor: 5,
}
const INFO_NUMBERS = { 2: { openTypeOS2Type: [1] }, 3: {} }
const withInfo = (version: 2 | 3) =>
  FILES[version].replace('unitsPerEm', `${INFO[version]}\nunitsPerEm`)

it.each([2, 3] as const)(
  'reads and writes the font info of a Glyphs %i file',
  async (version) => {
    const text = withInfo(version)
    expect((await read(text)).fontData.fontInfo).toEqual({
      ...INFO_TEXTS,
      customData: INFO_NUMBERS[version],
    })
    await save(text, `info-${version}`)
    const same = parse(await exportAs(`info-${version}`, version))
    const before = parse(text)
    expect(same.properties).toEqual(before.properties)
    expect(same.copyright).toEqual(before.copyright)
    expect(same.customParameters).toEqual(before.customParameters ?? [])

    const other = await exportAs(`info-${version}`, version === 2 ? 3 : 2)
    expect((await read(other)).fontData.fontInfo).toEqual({
      ...INFO_TEXTS,
      customData: INFO_NUMBERS[version],
    })
  }
)

it.each([2, 3] as const)(
  'writes edited font info to version %i',
  async (version) => {
    await save(withInfo(version), `info-edited-${version}`, (fontData) => ({
      ...fontData,
      unitsPerEm: 2048,
      fontInfo: {
        ...fontData.fontInfo!,
        copyright: '(c) New',
        designer: undefined,
        trademark: 'Test is a trademark',
        versionMinor: 12,
      },
    }))
    const text = await exportAs(`info-edited-${version}`, version)
    const rest: Partial<typeof INFO_TEXTS> = { ...INFO_TEXTS }
    delete rest.designer
    const { fontData } = await read(text)
    expect(fontData.unitsPerEm).toBe(2048)
    expect(fontData.fontInfo).toEqual({
      ...rest,
      copyright: '(c) New',
      trademark: 'Test is a trademark',
      versionMinor: 12,
      customData: INFO_NUMBERS[version],
    })
    if (version === 3) expect(text).toContain('(c) Prüfung')
  }
)

const PARAMETERS = {
  font: `customParameters = ( { name = "Use Typo Metrics"; value = 1; }, { name = panose; value = ( 2, 11, 5, 2, 4, 5, 4, 2, 2, 4 ); }, { name = codePageRanges; value = ( 1252, 950, "bit 29" ); }, { name = hheaLineGap; value = 90; } );`,
  masters: [
    'customParameters = ( { name = winAscent; value = 1050; }, { name = hheaAscender; value = 980; }, { name = underlinePosition; value = -120; }, { name = hheaDescender; value = -1; disabled = 1; } );',
    'customParameters = ( { name = winAscent; value = 1050; }, { name = hheaAscender; value = 980; }, { name = underlinePosition; value = -140; } );',
  ],
}
const PARAMETER_VALUES = {
  openTypeOS2Selection: [7],
  openTypeOS2Panose: [2, 11, 5, 2, 4, 5, 4, 2, 2, 4],
  openTypeOS2CodePageRanges: [0, 20, 29],
  openTypeHheaLineGap: 90,
  openTypeOS2WinAscent: 1050,
  openTypeHheaAscender: 980,
  postscriptUnderlinePosition: -120,
}
const withParameters = (version: 2 | 3) =>
  FILES[version]
    .replace('unitsPerEm', `${PARAMETERS.font}\nunitsPerEm`)
    .replace('id = "m-1";', `id = "m-1"; ${PARAMETERS.masters[0]}`)
    .replace('id = "m-2";', `id = "m-2"; ${PARAMETERS.masters[1]}`)

const listMasterValues = (document: GlyphsDocument, name: string) =>
  (document.fontMaster as Record<string, unknown>[]).map(
    ({ customParameters }) =>
      (customParameters as { name: string; value: unknown }[]).find(
        (item) => item.name === name
      )?.value
  )

it.each([2, 3] as const)(
  'reads and writes the line heights and flags of a Glyphs %i file',
  async (version) => {
    const text = withParameters(version)
    const { fontInfo } = (await read(text)).fontData
    expect(fontInfo!.customData).toEqual(PARAMETER_VALUES)

    const id = `parameters-${version}`
    await save(text, id)
    const same = parse(await exportAs(id, version))
    expect(same.customParameters).toEqual(parse(text).customParameters)
    expect(same.fontMaster).toEqual(parse(text).fontMaster)
    const other = await exportAs(id, version === 2 ? 3 : 2)
    expect((await read(other)).fontData.fontInfo!.customData).toEqual(
      PARAMETER_VALUES
    )
  }
)

it('writes edited line heights to the masters that shared them', async () => {
  const values = {
    openTypeOS2Selection: [8],
    openTypeOS2CodePageRanges: [1, 30],
    openTypeHheaLineGap: 0,
    openTypeOS2WinAscent: 1100,
    openTypeHheaDescender: -300,
    postscriptUnderlinePosition: -130,
  }
  await save(withParameters(3), 'parameters-edited', (fontData) => ({
    ...fontData,
    fontInfo: {
      ...fontData.fontInfo!,
      customData: { ...fontData.fontInfo!.customData, ...values },
    },
  }))
  const text = await exportAs('parameters-edited', 3)
  expect((await read(text)).fontData.fontInfo!.customData).toEqual({
    ...PARAMETER_VALUES,
    ...values,
  })
  const document = parse(text)
  expect(listMasterValues(document, 'winAscent')).toEqual([1100, 1100])
  expect(listMasterValues(document, 'underlinePosition')).toEqual([-130, -140])
  expect(listMasterValues(document, 'hheaLineGap')).toEqual([
    undefined,
    undefined,
  ])
})

it('leaves line heights alone when the first master changes', async () => {
  const text = withParameters(3)
  const removeFirst = (fontData: FontData): FontData => ({
    ...fontData,
    sources: { 'm-2': fontData.sources!['m-2'] },
  })
  await save(text, 'parameters-removed', removeFirst)
  expect(
    listMasterValues(
      parse(await exportAs('parameters-removed', 3)),
      'underlinePosition'
    )
  ).toEqual([-140])

  await save(text, 'parameters-removed-edited', (fontData) => ({
    ...removeFirst(fontData),
    fontInfo: {
      ...fontData.fontInfo!,
      customData: { postscriptUnderlinePosition: -100 },
    },
  }))
  expect(
    listMasterValues(
      parse(await exportAs('parameters-removed-edited', 3)),
      'underlinePosition'
    )
  ).toEqual([-100])

  await save(text, 'parameters-default', (fontData) => ({
    ...fontData,
    axes: {
      ...fontData.axes!,
      axes: fontData.axes!.axes.map((axis) => ({
        ...axis,
        defaultValue: 'maxValue' in axis ? axis.maxValue : axis.defaultValue,
      })),
    },
  }))
  const { fontMaster } = parse(await exportAs('parameters-default', 3))
  const values = Object.fromEntries(
    (fontMaster as Record<string, unknown>[]).map((master) => [
      master.id,
      listMasterValues(
        { fontMaster: [master] } as unknown as GlyphsDocument,
        'underlinePosition'
      )[0],
    ])
  )
  expect(values).toEqual({ 'm-1': -120, 'm-2': -140 })
})

it('reads line heights as font files keep them', async () => {
  const text = withParameters(2)
    .replaceAll('value = 1050', 'value = "-1050.6"')
    .replaceAll('value = 980', 'value = 979.6')
  expect((await read(text)).fontData.fontInfo!.customData).toEqual({
    ...PARAMETER_VALUES,
    openTypeOS2WinAscent: 1051,
  })
  await save(text, 'parameters-rounded')
  expect(parse(await exportAs('parameters-rounded', 2)).fontMaster).toEqual(
    parse(text).fontMaster
  )
})

it('keeps line heights that an older project did not read', async () => {
  await save(withParameters(2), 'parameters-old', (fontData) => ({
    ...fontData,
    fontInfo: { ...fontData.fontInfo!, customData: {} },
  }))
  const document = parse(await exportAs('parameters-old', 2))
  const before = parse(withParameters(2))
  expect(document.customParameters).toEqual(before.customParameters)
  expect(document.fontMaster).toEqual(before.fontMaster)
})

it('keeps font info of the file that an older project did not read', async () => {
  const saveInfo = (id: string, version = {}) =>
    saveOld(withInfo(2), id, (fontData) => ({
      ...fontData,
      fontInfo: { familyName: 'Test Sans', customData: {}, ...version },
    }))
  await saveInfo('info-old')
  const document = parse(await exportAs('info-old', 2))
  expect(document).toMatchObject({ copyright: '(c) Test', versionMinor: 5 })
  await saveInfo('info-old-version', { versionMajor: 3 })
  expect(parse(await exportAs('info-old-version', 2))).toMatchObject({
    copyright: '(c) Test',
    versionMajor: 3,
  })
})

it('keeps disabled code, notes and labels of features', async () => {
  const fields = `classes = ( { code = "A B"; disabled = 1; name = Off; } );
featurePrefixes = ( { code = "lookup off { sub A by B; } off;\\n"; disabled = 1; name = Old; notes = why; } );
features = ( { code = "sub A B by AB;\\n"; tag = liga; }, { code = ""; disabled = 1; tag = dlig; }, { code = "sub A by B;\\n"; disabled = 1; labels = ( { language = dflt; value = "Round A"; } ); tag = ss01; } );`
  const text = FILES[3].replace(FEATURES[3], fields)
  const pick = ({ classes, featurePrefixes, features }: GlyphsDocument) => ({
    classes,
    featurePrefixes,
    features,
  })
  const { fontData } = await read(text)
  expect(generateFea(fontData.openTypeFeatures!).text).not.toContain('off')
  await save(text, 'extras')
  expect(pick(parse(await exportAs('extras', 3)))).toEqual(pick(parse(text)))

  await save(text, 'extras-edited', (data) => ({
    ...data,
    openTypeFeatures: {
      ...data.openTypeFeatures!,
      lookups: data.openTypeFeatures!.lookups.slice(0, 1),
    },
  }))
  const edited = pick(parse(await exportAs('extras-edited', 3)))
  expect(edited.classes).toEqual(pick(parse(text)).classes)
  expect(edited.featurePrefixes).toContainEqual(
    (parse(text).featurePrefixes as unknown[])[0]
  )
})

const small = (masters: string, layers: string, fields = '') => `{
${fields}
familyName = Small;
fontMaster = ( ${masters} );
glyphs = ( { glyphname = A; layers = ( ${layers} ); unicode = 0041; } );
unitsPerEm = 1000;
versionMajor = 1;
versionMinor = 0;
}`
const plain = (id: string, fields = '') =>
  `{ layerId = "${id}"; associatedMasterId = "${id}"; width = 500; ${fields} }`
const special = (id: string, master: string, name: string) =>
  `{ associatedMasterId = "${master}"; layerId = "${id}"; name = "${name}"; width = 500; }`
const layersIn = (text: string) =>
  parse(text).glyphs![0].layers as Record<string, unknown>[]
const convert = async (text: string, id: string, to: 2 | 3) => {
  await save(text, id)
  return exportAs(id, to)
}

it('takes axes that a layer does not mention from its master', async () => {
  const text = small(
    '{ id = a; weightValue = 50; }, { id = b; weightValue = 50; widthValue = 1000; }',
    [
      plain('a'),
      plain('b'),
      special('x', 'a', '{75}'),
      special('y', 'b', '{75}'),
    ].join(', ')
  )
  const { layers } = (await read(text)).fontData.glyphs.A
  expect(layers!.x.braceLocation).toEqual({ Weight: 75, Width: 100 })
  expect(layers!.y.braceLocation).toEqual({ Weight: 75, Width: 1000 })
  const converted = layersIn(await convert(text, 'brace-width', 3))
  expect(converted[3].attributes).toEqual({ coordinates: [75, 1000] })
  const same = layersIn(await exportAs('brace-width', 2))
  expect(same.map(({ name }) => name).slice(2)).toEqual(['{75}', '{75}'])
})

it('reads and writes Glyphs 2 axes by position', async () => {
  const text = small(
    '{ id = a; weightValue = 50; }, { customValue = 80; id = b; weightValue = 90; }',
    [plain('a'), plain('b'), special('x', 'a', 'mid {70, 100, 50}')].join(', ')
  )
  const { fontData } = await read(text)
  expect(fontData.glyphs.A.layers!.x.braceLocation).toEqual({
    Weight: 70,
    Custom: 50,
  })
  const document = parse(await convert(text, 'position', 2))
  expect(document.fontMaster).toEqual(parse(text).fontMaster)
  expect(document.customParameters).toEqual([])
  expect(
    (document.glyphs![0].layers as Record<string, unknown>[])[2].name
  ).toBe('mid {70, 100, 50}')
})

it('lists the axes for Glyphs 2 when they are in another order', async () => {
  const text = `{
.formatVersion = 3;
axes = ( { name = Width; tag = wdth; }, { name = Weight; tag = wght; } );
fontMaster = (
{ axesValues = ( 75, 400 ); id = a; name = Regular; },
{ axesValues = ( 100, 700 ); id = b; name = Bold; }
);
glyphs = ( { glyphname = A; layers = ( ${plain('a')}, ${plain('b')},
{ associatedMasterId = a; attributes = { coordinates = ( 75, 500 ); }; layerId = x; name = b; width = 1; },
{ associatedMasterId = a; attributes = { axisRules = ( { min = 90; } ); }; layerId = y; name = c; width = 1; },
{ associatedMasterId = a; layerId = z; name = "Test [2]"; width = 1; } ); } );
unitsPerEm = 1000;
}`
  const converted = await convert(text, 'order', 2)
  expect(parse(converted).customParameters).toEqual([
    {
      name: 'Axes',
      value: [
        { Name: 'Width', Tag: 'wdth' },
        { Name: 'Weight', Tag: 'wght' },
      ],
    },
  ])
  const { fontData } = await read(converted)
  expect(Object.values(fontData.sources!).map((s) => s.location)).toEqual([
    { Width: 75, Weight: 400 },
    { Width: 100, Weight: 700 },
  ])
  const { x, y, z } = fontData.glyphs.A.layers!
  expect(x.braceLocation).toEqual({ Width: 75, Weight: 500 })
  expect(y.bracketAxisRules).toEqual({ Width: { min: 90 } })
  expect([z.type, z.name]).toEqual(['backup', 'Test (2)'])
})

it('leaves masters of older projects as the file had them', async () => {
  const text = small(
    '{ id = a; }, { customValue = 50; id = b; weightValue = 90; }',
    [plain('a'), plain('b')].join(', ')
  )
  await saveOld(text, 'old-custom', (fontData) => ({
    ...fontData,
    sources: Object.fromEntries(
      Object.values(fontData.sources!).map((source) => [
        source.id,
        {
          ...source,
          location: {
            ...source.location,
            Custom: source.location.Custom || 100,
          },
        },
      ])
    ),
  }))
  expect(parse(await exportAs('old-custom', 2)).fontMaster).toEqual(
    parse(text).fontMaster
  )
})

// As the importer read any file: it only knew weight, width and custom.
const readAsBefore = (
  fields: ['Weight' | 'Width', string][],
  locations: Record<string, number>[]
) =>
  function edit(fontData: FontData): FontData {
    return {
      ...fontData,
      axes: {
        mappings: [],
        axes: fields.map(([name, tag]) => {
          const values = locations.map((location) => location[name])
          return {
            name,
            label: name,
            tag,
            minValue: Math.min(...values),
            defaultValue: values[0],
            maxValue: Math.max(...values),
          }
        }),
      },
      sources: Object.fromEntries(
        Object.values(fontData.sources!).map((source, index) => [
          source.id,
          { ...source, location: locations[index] },
        ])
      ),
    }
  }

it('keeps the axes of a file that an older project could not read', async () => {
  const text = small(
    '{ axesValues = (14,17); id = a; }, { axesValues = (72,220); id = b; }',
    [plain('a'), plain('b')].join(', '),
    `.formatVersion = 3; axes = ( { name = "Optical Size"; tag = opsz; }, { name = Weight; tag = wght; } );
instances = ( { axesValues = (72,220); name = Bold; } );`
  )
  const read = readAsBefore(
    [['Weight', 'wght']],
    [{ Weight: 100 }, { Weight: 100 }]
  )
  const pick = ({ axes, fontMaster, instances }: GlyphsDocument) => ({
    axes,
    masters: fontMaster!.map(({ axesValues }) => axesValues),
    instances,
  })
  await saveOld(text, 'old-g3', read)
  expect(pick(parse(await exportAs('old-g3', 3)))).toEqual(pick(parse(text)))

  // Only the axis that was moved since then says where it is.
  await saveOld(text, 'old-g3-moved', (fontData) => {
    const old = read(fontData)
    old.sources!.b.location = { Weight: 700 }
    return old
  })
  expect(pick(parse(await exportAs('old-g3-moved', 3))).masters).toEqual([
    [14, 17],
    [72, 700],
  ])
})

const WIDTH_FIRST = small(
  '{ id = a; weightValue = 75; widthValue = 100; }, { id = b; weightValue = 50; widthValue = 900; }',
  [plain('a'), plain('b'), special('x', 'a', '{75, 500}')].join(', '),
  `customParameters = ( { name = Axes; value = ( { Name = Width; Tag = wdth; }, { Name = Weight; Tag = wght; } ); } );
instances = ( { interpolationWeight = 60; interpolationWidth = 300; name = Mid; } );`
)
const pickG2 = ({ fontMaster, instances }: GlyphsDocument) => [
  fontMaster!.map(({ weightValue, widthValue }) => [weightValue, widthValue]),
  instances,
]

it('keeps the order of axes that an older project called by position', async () => {
  const text = WIDTH_FIRST
  const read = readAsBefore(
    [
      ['Weight', 'wght'],
      ['Width', 'wdth'],
    ],
    [
      { Weight: 75, Width: 100 },
      { Weight: 50, Width: 900 },
    ]
  )
  await saveOld(text, 'old-order', read)
  expect(pickG2(parse(await exportAs('old-order', 2)))).toEqual(
    pickG2(parse(text))
  )
  const converted = parse(await exportAs('old-order', 3))
  expect(converted.axes).toMatchObject([{ name: 'Width' }, { name: 'Weight' }])
  expect(converted.fontMaster).toMatchObject([
    { axesValues: [75, 100] },
    { axesValues: [50, 900] },
  ])

  await saveOld(text, 'old-order-moved', (fontData) => {
    const old = read(fontData)
    old.sources!.b.location = { Weight: 55, Width: 900 }
    return old
  })
  expect(pickG2(parse(await exportAs('old-order-moved', 2)))[0]).toEqual([
    [75, 100],
    [55, 900],
  ])
})

// As the axis names are changed in Font Settings.
const renameTo =
  (names: Record<string, [string, string]>) =>
  (fontData: FontData): FontData => ({
    ...fontData,
    axes: {
      mappings: [],
      axes: fontData.axes!.axes.map((axis) => ({
        ...axis,
        name: names[axis.name]?.[0] ?? axis.name,
        tag: names[axis.name]?.[1] ?? axis.tag,
      })),
    },
    sources: Object.fromEntries(
      Object.values(fontData.sources!).map((source) => [
        source.id,
        {
          ...source,
          location: renameAxisKeys(
            source.location,
            Object.fromEntries(
              Object.entries(names).map(([name, [next]]) => [name, next])
            )
          ),
        },
      ])
    ),
  })

it('keeps the places of axes whose wrong names were corrected', async () => {
  const read = readAsBefore(
    [
      ['Weight', 'wght'],
      ['Width', 'wdth'],
    ],
    [
      { Weight: 75, Width: 100 },
      { Weight: 50, Width: 900 },
    ]
  )
  for (const [id, tags] of [
    ['names-and-tags', ['wdth', 'wght']],
    ['names', ['wght', 'wdth']],
  ] as const) {
    const swap = renameTo({
      Weight: ['Width', tags[0]],
      Width: ['Weight', tags[1]],
    })
    await saveOld(WIDTH_FIRST, id, (fontData) => swap(read(fontData)))
    expect(pickG2(parse(await exportAs(id, 2)))).toEqual(
      pickG2(parse(WIDTH_FIRST))
    )
    // The names alone could be changed before, not those of the locations.
    await saveOld(WIDTH_FIRST, `${id}-only`, (fontData) => ({
      ...swap(read(fontData)),
      sources: read(fontData).sources,
    }))
    expect(pickG2(parse(await exportAs(`${id}-only`, 2)))).toEqual(
      pickG2(parse(WIDTH_FIRST))
    )
  }
})

it.each([2, 3] as const)(
  'keeps instances of a Glyphs %i file when an axis gets a new name and tag',
  async (version) => {
    const text = small(
      version === 2
        ? '{ id = a; weightValue = 20; }, { id = b; weightValue = 90; }'
        : '{ axesValues = (20); id = a; }, { axesValues = (90); id = b; }',
      [plain('a'), plain('b')].join(', '),
      version === 2
        ? 'instances = ( { interpolationWeight = 60; name = Mid; } );'
        : '.formatVersion = 3; axes = ( { name = Weight; tag = wght; } ); instances = ( { axesValues = (60); name = Mid; } );'
    )
    const id = `new-tag-${version}`
    await save(text, id, renameTo({ Weight: ['Optical', 'opsz'] }))
    const document = parse(await exportAs(id, 3))
    expect(document.axes).toMatchObject([{ name: 'Optical', tag: 'opsz' }])
    expect(document.instances).toEqual([{ axesValues: [60], name: 'Mid' }])
  }
)

it('reads the default of the file for a master added to an older project', async () => {
  const text = small(
    '{ id = a; weightValue = 20; }, { id = b; weightValue = 90; }, { customValue = 12; id = c; weightValue = 20; }',
    ['a', 'b', 'c'].map((id) => plain(id)).join(', ')
  )
  const read = readAsBefore(
    [
      ['Weight', 'wght'],
      ['Custom', 'XXXX'],
    ],
    [
      { Weight: 20, Custom: 100 },
      { Weight: 90, Custom: 100 },
      { Weight: 20, Custom: 12 },
    ]
  )
  await saveOld(text, 'old-added', (fontData) => {
    const old = read(fontData)
    const location = { Weight: 60, Custom: 100 }
    return {
      ...old,
      sources: { ...old.sources, n: { id: 'n', name: 'New', location } },
    }
  })
  const masters = parse(await exportAs('old-added', 3)).fontMaster!
  expect(masters.map(({ axesValues }) => axesValues)).toEqual([
    [20, 0],
    [90, 0],
    [20, 12],
    [60, 0],
  ])
})

it('writes the axes in a new order when the list of the file no longer fits', async () => {
  await save(WIDTH_FIRST, 'renamed-axis', (fontData) => ({
    ...fontData,
    axes: {
      mappings: [],
      axes: fontData.axes!.axes.map((axis) =>
        axis.name === 'Weight' ? { ...axis, name: 'Wt' } : axis
      ),
    },
    sources: Object.fromEntries(
      Object.values(fontData.sources!).map((source) => [
        source.id,
        {
          ...source,
          location: {
            Width: source.location.Width,
            Wt: source.location.Weight,
          },
        },
      ])
    ),
  }))
  const document = parse(await exportAs('renamed-axis', 2))
  expect(pickG2(document)).toEqual(pickG2(parse(WIDTH_FIRST)))
  expect(document.customParameters).toEqual([
    {
      name: 'Axes',
      value: [
        { Name: 'Width', Tag: 'wdth' },
        { Name: 'Wt', Tag: 'wght' },
      ],
    },
  ])
})

it('keeps edits that make a new project look like an older one', async () => {
  const text = small(
    '{ axesValues = (400); id = a; }, { axesValues = (100); id = b; }',
    [plain('a'), plain('b')].join(', '),
    '.formatVersion = 3; axes = ( { name = Weight; tag = wght; } );'
  )
  await save(text, 'moved-to-100', (fontData) => ({
    ...fontData,
    sources: Object.fromEntries(
      Object.values(fontData.sources!).map((source) => [
        source.id,
        { ...source, location: { Weight: 100 } },
      ])
    ),
  }))
  expect(parse(await exportAs('moved-to-100', 3)).fontMaster).toMatchObject([
    { axesValues: [100] },
    { axesValues: [100] },
  ])
})

it('reads instances of files that Kumiko converted before', async () => {
  const text = small(
    '{ id = a; weightValue = 20; }, { id = b; weightValue = 90; }, { id = c; }',
    [plain('a'), plain('b'), plain('c')].join(', '),
    '.formatVersion = 3; instances = ( { interpolationWeight = 90; name = Bold; } );'
  )
  const document = parse(await convert(text, 'old-conversion', 3))
  expect(document.instances).toEqual([{ axesValues: [90], name: 'Bold' }])
  expect(document.fontMaster!.map(({ axesValues }) => axesValues)).toEqual([
    [20],
    [90],
    [100],
  ])
})

it('places instances on the axes that the project has now', async () => {
  const text = small(
    '{ axesValues = (75,100); id = a; }, { axesValues = (100,900); id = b; }',
    [plain('a'), plain('b')].join(', '),
    `.formatVersion = 3; axes = ( { name = Width; tag = wdth; }, { name = Weight; tag = wght; } );
instances = ( { axesValues = (90,400); name = Mid; } );`
  )
  await save(text, 'less-axes', (fontData) => ({
    ...fontData,
    axes: { mappings: [], axes: fontData.axes!.axes.slice(1) },
  }))
  const document = parse(await exportAs('less-axes', 3))
  expect(document.instances).toEqual([{ axesValues: [400], name: 'Mid' }])
})

it('keeps the drawing of the master that is left', async () => {
  const text = small(
    '{ id = a; weightValue = 5; }, { id = b; weightValue = 9; }',
    `${plain('a')}, { associatedMasterId = b; layerId = b; width = 777; }`
  )
  await save(text, 'first-removed', (fontData) => ({
    ...fontData,
    sources: { b: fontData.sources!.b },
  }))
  const layers = layersIn(await exportAs('first-removed', 2))
  expect(layers.map(({ layerId, width }) => [layerId, width])).toEqual([
    ['b', 777],
  ])
})

it('ignores parameters that are disabled', async () => {
  const { fontData } = await read(
    small(
      '{ id = a; weightValue = 5; }, { id = b; weightValue = 9; }',
      [plain('a'), plain('b')].join(', '),
      `customParameters = ( { disabled = 1; name = vendorID; value = OLD; }, { disabled = 1; name = Axes; value = ( { Name = Height; Tag = HGHT; } ); } );`
    )
  )
  expect(fontData.fontInfo?.vendorID).toBeUndefined()
  expect(fontData.axes?.axes.map(({ name }) => name)).toEqual(['Weight'])
})

it('converts the metrics, angle and classes of each master', async () => {
  const text = small(
    `{ ascender = 800; capHeight = 700; descender = -200; id = a; italicAngle = 11; weight = Light; weightValue = 20; width = Condensed; xHeight = 517; },
{ ascender = 810; capHeight = 700; descender = -210; id = b; weightValue = 90; xHeight = 547; }`,
    [plain('a'), plain('b')].join(', '),
    `instances = ( { interpolationWeight = 90; name = Bold; weightClass = Bold; widthClass = Condensed; } );`
  )
  const converted = parse(await convert(text, 'metrics', 3))
  expect(converted.fontMaster).toMatchObject([
    {
      name: 'Condensed Light',
      metricValues: [
        { pos: 800 },
        { pos: 700 },
        { pos: 517 },
        {},
        { pos: -200 },
        { pos: 11 },
      ],
    },
    {
      name: 'Regular',
      metricValues: [
        { pos: 810 },
        { pos: 700 },
        { pos: 547 },
        {},
        { pos: -210 },
        {},
      ],
    },
  ])
  expect(converted.instances).toMatchObject([
    { axesValues: [90], weightClass: 700, widthClass: 3 },
  ])
  const back = parse(
    await convert(await exportAs('metrics', 3), 'metrics-back', 2)
  )
  expect(back.fontMaster).toMatchObject([
    { italicAngle: 11, xHeight: 517 },
    { descender: -210, xHeight: 547 },
  ])
  expect(back.instances).toMatchObject([
    { weightClass: 'Bold', widthClass: 'Condensed' },
  ])
})

it('writes edited metrics and leaves out layers of a removed master', async () => {
  const extra = '{ layerId = "old"; associatedMasterId = "m-2"; name = old; }'
  const text = FILES[3].replace(
    '{ layerId = "m-2"; width = 600; }',
    (layer) => `${layer}, ${extra}`
  )
  await save(text, 'removed', (fontData) => {
    const [light] = Object.values(fontData.sources!)
    return {
      ...fontData,
      sources: {
        [light.id]: {
          ...light,
          lineMetricsHorizontalLayout: { ascender: { value: 950 } },
        },
      },
    }
  })
  const document = parse(await exportAs('removed', 3))
  expect(document.fontMaster).toEqual([
    {
      ...parse(text).fontMaster![0],
      metricValues: [
        { pos: 950 },
        ...(parse(text).fontMaster![0].metricValues as object[]).slice(1),
      ],
    },
  ])
  const layers = document.glyphs!.flatMap(
    (item) => item.layers as Record<string, unknown>[]
  )
  expect(new Set(layers.map((item) => item.associatedMasterId))).toEqual(
    new Set(['m-1'])
  )
})

it('does not make up an axis for a file without any', async () => {
  const text = `{
.formatVersion = 3;
fontMaster = ( { id = a; name = Regular; } );
glyphs = ( { glyphname = A; layers = ( ${plain('a')} ); } );
unitsPerEm = 1000;
}`
  const document = parse(await convert(text, 'no-axes', 3))
  expect(document.axes).toBeUndefined()
  expect(document.fontMaster).toEqual(parse(text).fontMaster)
})

it('gives an added master a place for the user like the others', async () => {
  const axisLocation = (value: number) =>
    `customParameters = ( { name = "Axis Location"; value = ( { Axis = Weight; Location = ${value}; } ); } );`
  const text = small(
    `{ ${axisLocation(300)} id = a; weightValue = 20; }, { ${axisLocation(700)} id = b; weightValue = 100; }`,
    [plain('a'), plain('b')].join(', ')
  )
  await save(text, 'mapped', (fontData) => ({
    ...fontData,
    sources: {
      ...fontData.sources,
      c: { id: 'c', name: 'Mid', location: { Weight: 60 } },
    },
  }))
  const { fontMaster } = parse(await exportAs('mapped', 2))
  expect(fontMaster![2].customParameters).toEqual([
    { name: 'Axis Location', value: [{ Axis: 'Weight', Location: 500 }] },
  ])
})

const at = (value: number) =>
  `customParameters = ( { name = "Axis Location"; value = ( { Axis = Weight; Location = ${value}; } ); } );`
const readWeight = async (
  masters: string[],
  { version = 2, fields = '' }: { version?: 2 | 3; fields?: string } = {}
) => {
  const values = [20, 100, 180]
  const text = small(
    masters
      .map((parameters, index) =>
        version === 2
          ? `{ ${parameters} id = m${index}; weightValue = ${values[index]}; }`
          : `{ ${parameters} id = m${index}; axesValues = ( ${values[index]} ); }`
      )
      .join(', '),
    masters.map((_, index) => plain(`m${index}`)).join(', '),
    version === 2
      ? fields
      : `.formatVersion = 3; axes = ( { name = Weight; tag = wght; } ); ${fields}`
  )
  const { fontData } = await read(text)
  expect(
    Object.values(fontData.sources!).map(({ location }) => location.Weight)
  ).toEqual(values.slice(0, masters.length))
  const { minValue, defaultValue, maxValue, mapping } = fontData.axes!.axes[0]
  return { range: [minValue, defaultValue, maxValue], mapping }
}

it.each([2, 3] as const)(
  'reads where the axes of a Glyphs %i file are for the user',
  async (version) => {
    const place = version === 2 ? 'interpolationWeight = ' : 'axesValues = '
    const instance = (design: number, user: number, more = '') =>
      `{ ${place}${version === 2 ? design : `( ${design} )`}; name = I; ${at(user)} ${more} }`
    expect(
      await readWeight([at(300), at(700)], {
        version,
        fields: `instances = ( ${instance(40, 400)}, ${instance(60, 650, 'exports = 0;')} );`,
      })
    ).toEqual({
      range: [300, 300, 700],
      mapping: [
        [300, 20],
        [400, 40],
        [700, 100],
      ],
    })
  }
)

it('prefers the map of the whole font and completes its ends', async () => {
  const fields =
    'customParameters = ( { name = "Axis Mappings"; value = { wght = { 100 = 0; 400 = 60; 900 = 200; }; }; } );'
  expect(await readWeight([at(1), at(2)], { version: 3, fields })).toEqual({
    range: [200, 200, 542.8571],
    mapping: [
      [100, 0],
      [200, 20],
      [400, 60],
      [542.8571, 100],
      [900, 200],
    ],
  })
})

it('keeps places with many decimals as one entry', async () => {
  expect(await readWeight([at(333.33333), at(700)])).toEqual({
    range: [333.33333, 333.33333, 700],
    mapping: [
      [333.33333, 20],
      [700, 100],
    ],
  })
})

it('keeps the values of the design when a file gives no usable place', async () => {
  const unmapped = { range: [20, 20, 100], mapping: undefined }
  expect(await readWeight([at(300), ''])).toEqual(unmapped)
  expect(await readWeight([at(400), at(400)])).toEqual(unmapped)
  expect(await readWeight([at(20), at(100)])).toEqual(unmapped)
  expect(await readWeight([at(0), at(-10)])).toEqual(unmapped)
  expect(await readWeight([at(300), at(700), at(500)])).toEqual({
    range: [20, 20, 180],
    mapping: undefined,
  })
})

it('writes a designspace source that is only a layer as an intermediate layer', async () => {
  const layer = (id: string, width: number) => ({
    id,
    name: id,
    type: 'master' as const,
    associatedMasterId: id,
    paths: [],
    componentRefs: [],
    anchors: [],
    guidelines: [],
    metrics: { lsb: 0, rsb: 0, width },
  })
  const makeGlyph = (id: string, ids: string[]) => ({
    id,
    name: id,
    unicodes: [],
    activeLayerId: 'Light',
    layerOrder: ids,
    layers: Object.fromEntries(ids.map((name) => [name, layer(name, 500)])),
  })
  const source = (id: string, Weight: number, ufoId: string) => ({
    id,
    name: id,
    location: { Weight },
    ufoId,
  })
  const fontData: FontData = {
    glyphs: {
      A: makeGlyph('A', ['Light', 'Bold']),
      B: makeGlyph('B', ['Light', 'Bold', 'mid · {90}']),
    },
    glyphOrder: ['A', 'B'],
    unitsPerEm: 1000,
    axes: {
      axes: [
        {
          name: 'Weight',
          label: 'Weight',
          tag: 'wght',
          minValue: 20,
          defaultValue: 20,
          maxValue: 180,
        },
      ],
      mappings: [],
    },
    sources: {
      Light: source('Light', 20, 'Light.ufo'),
      'mid · {90}': source('mid · {90}', 90, 'Light.ufo'),
      Bold: source('Bold', 180, 'Bold.ufo'),
    },
    kerningPairsByMaster: { Bold: [], 'mid · {90}': [] },
  }
  await saveProjectDraft({
    id: 'layer-source',
    title: 'T',
    lastModified: 1,
    fontData,
  })
  for (const formatVersion of [2, 3] as const) {
    const { blob } = await serializeCanonicalGlyphsProjectToBlob({
      projectId: 'layer-source',
      formatVersion,
    })
    const { fontData: exported } = await read(await blob.text())
    expect(Object.keys(exported.sources!)).toEqual(['Light', 'Bold'])
    expect(Object.keys(exported.glyphs.A!.layers!)).toEqual(['Light', 'Bold'])
    expect(
      Object.values(exported.glyphs.B!.layers!).filter(
        ({ type }) => type === 'brace'
      )
    ).toMatchObject([
      { associatedMasterId: 'Light', braceLocation: { Weight: 90 } },
    ])
  }

  const middle = 'mid · {90}'
  fontData.glyphs.B!.layers!.alt = {
    ...layer('alt', 400),
    type: 'bracket' as const,
    associatedMasterId: middle,
    bracketAxisRules: { Weight: { min: 80 } },
  }
  fontData.glyphs.B!.layerOrder!.push('alt')
  await saveProjectDraft({
    id: 'layer-source-alternate',
    title: 'T',
    lastModified: 1,
    fontData,
  })
  const { blob } = await serializeCanonicalGlyphsProjectToBlob({
    projectId: 'layer-source-alternate',
    formatVersion: 3,
  })
  const { fontData: exported } = await read(await blob.text())
  expect(Object.keys(exported.sources!)).toContain(middle)
  expect(
    Object.values(exported.glyphs.B!.layers!).find(
      ({ type }) => type === 'bracket'
    )
  ).toMatchObject({ associatedMasterId: middle, metrics: { width: 400 } })
})

it.each([2, 3] as const)(
  'keeps an axis with a name of its own in a Glyphs %i file',
  async (version) => {
    const text = small(
      `{ ${at(300)} id = a; weightValue = 20; }, { ${at(700)} id = b; weightValue = 100; }`,
      [plain('a'), plain('b')].join(', '),
      `instances = ( { interpolationWeight = 40; name = I; ${at(400)} } );`
    )
    const id = `renamed-${version}`
    await save(text, id, (fontData) => {
      const [axis] = fontData.axes!.axes
      const rename = ({ Weight }: Record<string, number>) => ({
        weight: Weight,
      })
      return {
        ...fontData,
        axes: { ...fontData.axes!, axes: [{ ...axis, name: 'weight' }] },
        sources: Object.fromEntries(
          Object.entries(fontData.sources!).map(([key, item]) => [
            key,
            { ...item, location: rename(item.location) },
          ])
        ),
      }
    })
    const { fontData } = await read(await exportAs(id, version))
    expect(fontData.axes!.axes[0]).toMatchObject({
      name: 'weight',
      tag: 'wght',
      minValue: 300,
      maxValue: 700,
      mapping: [
        [300, 20],
        [400, 40],
        [700, 100],
      ],
    })
    expect(
      Object.values(fontData.sources!).map(({ location }) => location)
    ).toEqual([{ weight: 20 }, { weight: 100 }])
  }
)

const MASTER_GUIDES = {
  2: 'guideLines = ( { locked = 1; position = "{0, 380}"; }, { angle = 82.5; name = stem; position = "{10.5, 0}"; } );',
  3: 'guides = ( { locked = 1; lockAngle = 1; pos = (0,380); }, { angle = 82.5; name = stem; pos = (10.5,0); } );',
}
const withMasterGuides = (version: 2 | 3) =>
  FILES[version].replace('id = "m-1";', `${MASTER_GUIDES[version]} id = "m-1";`)
const masterOf = async (id: string, version: 2 | 3) =>
  parse(await exportAs(id, version)).fontMaster as Record<string, unknown>[]

it.each([2, 3] as const)(
  'keeps the guides of a master in a Glyphs %i file',
  async (version) => {
    const text = withMasterGuides(version)
    const key = version === 3 ? 'guides' : 'guideLines'
    const { fontData } = await read(text)
    expect(fontData.sources!['m-1'].guidelines).toMatchObject([
      { x: 0, y: 380, angle: 0, locked: true },
      { x: 10.5, y: 0, angle: 82.5, locked: false, name: 'stem' },
    ])
    expect(fontData.sources!['m-2']).not.toHaveProperty('guidelines')

    await save(text, `guides-${version}`)
    expect(await masterOf(`guides-${version}`, version)).toEqual(
      parse(text).fontMaster
    )

    const [own] = parse(text).fontMaster as Record<string, unknown>[]
    await save(text, `guides-edit-${version}`, (before) => {
      const next = structuredClone(before)
      next.sources!['m-1'].guidelines![1].x = 12.25
      return next
    })
    const [edited, other] = await masterOf(`guides-edit-${version}`, version)
    expect((edited[key] as unknown[])[0]).toEqual((own[key] as unknown[])[0])
    expect((edited[key] as unknown[])[1]).toMatchObject({
      angle: 82.5,
      name: 'stem',
      ...(version === 3 ? { pos: [12.25, 0] } : { position: '{12.25, 0}' }),
    })
    expect(other).not.toHaveProperty(key)

    await save(text, `guides-gone-${version}`, (before) => {
      const next = structuredClone(before)
      next.sources!['m-1'].guidelines = []
      return next
    })
    const [cleared] = await masterOf(`guides-gone-${version}`, version)
    expect(cleared).not.toHaveProperty(key)
  }
)

it('writes the guides of a master for the other version', async () => {
  await save(withMasterGuides(2), 'guides-convert')
  const [master] = await masterOf('guides-convert', 3)
  expect(master).not.toHaveProperty('guideLines')
  expect(master.guides).toEqual([
    { locked: 1, pos: [0, 380] },
    { angle: 82.5, name: 'stem', pos: [10.5, 0] },
  ])
})

it('converts the guides of a project from before they were read', async () => {
  const id = 'guides-old'
  await save(withMasterGuides(3), id)
  const record = (await loadKumikoProjectRecord(id))!
  for (const source of Object.values(record.sources!)) delete source.guidelines
  await saveKumikoProjectRecord(record)
  const [master] = await masterOf(id, 2)
  expect(master.guideLines).toMatchObject([
    { locked: 1, position: '{0, 380}' },
    { angle: 82.5, name: 'stem', position: '{10.5, 0}' },
  ])
  const { ufos } = await buildKumikoUfoExportManifest(id)
  const guides = ufos.map(({ metadata }) => metadata.fontinfo?.guidelines)
  expect(guides[0]).toMatchObject([
    { y: 380, name: ' [locked]' },
    { x: 10.5, angle: 82.5 },
  ])
  expect(guides[1]).toBeUndefined()
})

it('keeps entries of a master that are no guides', async () => {
  const text = withMasterGuides(3).replace(
    'guides = (',
    'guides = ( broken, { pos = nowhere; }, '
  )
  const { fontData } = await read(text)
  expect(fontData.sources!['m-1'].guidelines).toHaveLength(2)
  await save(text, 'guides-odd', (before) => {
    const next = structuredClone(before)
    next.sources!['m-1'].guidelines![1].x = 12
    return next
  })
  const [master] = await masterOf('guides-odd', 3)
  expect(master.guides).toMatchObject([
    'broken',
    { pos: 'nowhere' },
    { locked: 1, lockAngle: 1, pos: [0, 380] },
    { angle: 82.5, pos: [12, 0] },
  ])
})

it.each([2, 3] as const)(
  'keeps the comments of a glyph in a Glyphs %i file',
  async (version) => {
    const id = `comments-${version}`
    const comments = [
      {
        id: '2024',
        x: 12.5,
        y: -40,
        text: '起筆太重\n"quoted" \\ 42',
        author: '007',
        created: '2026-01-01T00:00:00.000Z',
        done: true,
        extra: { note: 'kept' },
        replies: [{ id: 'r', text: '1', author: 'Bob' }],
        masterId: 'm-2',
      },
      { id: 'b', x: 0, y: 0, text: '2', done: false, masterId: 'm-1' },
    ]
    await save(FILES[version], id, (fontData) => ({
      ...fontData,
      glyphs: {
        ...fontData.glyphs,
        A: { ...fontData.glyphs.A, comments, customData: { zoo: 'other' } },
      },
    }))
    const text = await exportAs(id, version)
    const { glyphs } = (await read(text)).fontData
    expect(glyphs.A.comments).toEqual(comments)
    expect(glyphs.A.customData).toEqual({ zoo: 'other' })
    expect(glyphs.B).not.toHaveProperty('comments')
    expect(text.split('fontEditor.comments')).toHaveLength(2)

    await save(text, id, (fontData) => ({
      ...fontData,
      glyphs: {
        ...fontData.glyphs,
        A: { ...fontData.glyphs.A, comments: undefined, customData: undefined },
      },
    }))
    expect(await exportAs(id, version)).not.toContain('userData')
  }
)
