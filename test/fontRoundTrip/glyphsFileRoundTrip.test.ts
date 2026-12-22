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
