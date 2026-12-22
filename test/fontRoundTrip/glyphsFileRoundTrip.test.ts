import 'fake-indexeddb/auto'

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
  edit = (fontData: FontData) => fontData
) => {
  const project = await read(text)
  await saveProjectDraft({
    id,
    title: id,
    lastModified: 1,
    ...project,
    fontData: edit(project.fontData),
  })
}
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
    expect(document.instances).toEqual([
      version === 3
        ? { axesValues: [160, 0], name: 'Bold', weightClass: 700 }
        : {
            interpolationWeight: 160,
            interpolationWidth: 0,
            name: 'Bold',
            weightClass: 'Bold',
          },
    ])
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
const withInfo = (version: 2 | 3) =>
  FILES[version].replace('unitsPerEm', `${INFO[version]}\nunitsPerEm`)

it.each([2, 3] as const)(
  'reads and writes the font info of a Glyphs %i file',
  async (version) => {
    const text = withInfo(version)
    expect((await read(text)).fontData.fontInfo).toEqual({
      ...INFO_TEXTS,
      customData: {},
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
      customData: {},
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
      customData: {},
    })
    if (version === 3) expect(text).toContain('(c) Prüfung')
  }
)

it('keeps font info of the file that an older project did not read', async () => {
  await save(withInfo(2), 'info-old', (fontData) => ({
    ...fontData,
    fontInfo: { familyName: 'Test Sans', customData: {} },
  }))
  const document = parse(await exportAs('info-old', 2))
  expect(document).toMatchObject({ copyright: '(c) Test', versionMinor: 5 })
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
