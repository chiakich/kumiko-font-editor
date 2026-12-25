import 'fake-indexeddb/auto'
import { expect, it } from 'vitest'
import type { FontData, GlyphData } from '@/domain'
import { importGlyphsFile } from '@/lib/fontFormats/adapters/glyphs'
import {
  parseDesignspace,
  serializeDesignspace,
} from '@/lib/fontFormats/designspace'
import { importUfoWorkspaceEntries } from '@/lib/fontFormats/ufoFormat'
import { materializeUfoTree } from '@/lib/fontFormats/ufoMaterialize'
import { parseXmlPlist } from '@/lib/fontFormats/ufoPlist'
import {
  listKumikoGlyphRecordsForProject,
  loadKumikoProjectRecord,
  saveKumikoGlyphRecord,
  saveKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import {
  loadProjectDraftMetadata,
  saveProjectDraft,
} from '@/lib/project/projectRepository'
import { listing, plist } from '../git/collaborationHarness'

const PREFIX = 'com.schriftgestaltung.Glyphs.'
const NAMES = ['A', '_part', 'dotcomb']
const strings = (values: Record<string, string>) =>
  Object.entries(values)
    .map(([key, value]) => `<key>${key}</key><string>${value}</string>`)
    .join('')
const list = (names: string[]) =>
  `<key>public.skipExportGlyphs</key><array>${names.map((name) => `<string>${name}</string>`).join('')}</array>`
const glif = (name: string, lib = '') =>
  `<?xml version='1.0' encoding='UTF-8'?>
<glyph name="${name}" format="2">
  <advance width="500"/>
  <outline>
  </outline>${lib && `\n  <lib>\n    <dict>${lib}</dict>\n  </lib>`}
</glyph>
`
const PART = {
  [`${PREFIX}category`]: 'Letter',
  [`${PREFIX}subCategory`]: 'Component',
  [`${PREFIX}glyph.leftMetricsKey`]: '=A',
  [`${PREFIX}layer.leftMetricsKey`]: '=A+10',
  'org.example.other': 'kept',
}
const ufo = (dir: string, lib = '', part = PART as Record<string, string>) => ({
  [`${dir}/metainfo.plist`]: plist(
    '<dict><key>formatVersion</key><integer>3</integer></dict>'
  ),
  [`${dir}/fontinfo.plist`]: plist(
    `<dict><key>unitsPerEm</key><integer>1000</integer></dict>`
  ),
  [`${dir}/lib.plist`]: plist(`<dict>${lib}</dict>`),
  [`${dir}/glyphs/contents.plist`]: listing(NAMES),
  [`${dir}/glyphs/A.glif`]: glif('A'),
  [`${dir}/glyphs/_part.glif`]: glif('_part', strings(part)),
  [`${dir}/glyphs/dotcomb.glif`]: glif('dotcomb'),
})
const designspace = (lib = '') =>
  `<designspace format="4.1"><axes><axis tag="wght" name="Weight" minimum="100" default="100" maximum="700"/></axes><sources>${[
    ['Light', 100],
    ['Bold', 700],
  ]
    .map(
      ([name, value]) =>
        `<source filename="${name}.ufo" name="${name}"><location><dimension name="Weight" xvalue="${value}"/></location></source>`
    )
    .join(
      ''
    )}</sources>${lib && `<lib><dict>${lib}</dict></lib>`}</designspace>`

const importFiles = (files: Record<string, string>) =>
  importUfoWorkspaceEntries(
    Object.entries(files).map(([relativePath, text]) => ({
      relativePath,
      text,
    })),
    { title: 'Font', sourceFolderName: 'repo' } as never
  )

const save = async (
  id: string,
  { fontData, ...rest }: { fontData: FontData }
) => saveProjectDraft({ id, title: 'Font', lastModified: 1, ...rest, fontData })

const filesOf = async (projectId: string) => {
  const files: Record<string, string> = {}
  for await (const { path, text } of materializeUfoTree({ projectId })) {
    files[path] = text
  }
  return files
}
const libOf = (text: string) => parseXmlPlist(text) as Record<string, unknown>
const skippedIn = (text: string) => libOf(text)['public.skipExportGlyphs']
const editGlyph = async (
  id: string,
  name: string,
  change: Partial<GlyphData>
) => {
  const glyphs = await listKumikoGlyphRecordsForProject(id)
  const glyph = glyphs.find(({ glyphId }) => glyphId === name)!
  await saveKumikoGlyphRecord({ ...glyph, ...change } as typeof glyph)
}
// As older versions stored it.
const forgetFields = async (id: string) => {
  for (const glyph of await listKumikoGlyphRecordsForProject(id)) {
    await saveKumikoGlyphRecord({
      ...glyph,
      export: true,
      category: undefined,
      subCategory: undefined,
      leftMetricsKey: undefined,
      rightMetricsKey: undefined,
      widthMetricsKey: undefined,
    })
  }
  const project = (await loadKumikoProjectRecord(id))!
  delete project.sourceData!.ufo!.areSkippedGlyphsRead
  await saveKumikoProjectRecord(project)
}

const twoMasters = (lib = list(['_part']), names = lib) => ({
  'Font.designspace': designspace(lib),
  ...ufo('Light.ufo', names),
  ...ufo('Bold.ufo', names),
})
const PART_FIELDS = {
  export: false,
  category: 'Letter',
  subCategory: 'Component',
  leftMetricsKey: '=A',
  rightMetricsKey: null,
}

it.each([
  ['one UFO', ufo('Font.ufo', list(['_part']))],
  ['the designspace', twoMasters(list(['_part']), '')],
  ['the UFOs of a designspace', twoMasters('', list(['_part']))],
])('reads the fields of a glyph from %s', async (_, files) => {
  const { fontData } = await importFiles(files)
  expect(fontData.glyphs._part).toMatchObject(PART_FIELDS)
  expect(fontData.glyphs.A).toMatchObject({ export: true, category: null })
})

it('writes back what it read', async () => {
  const files = twoMasters()
  await save('same', await importFiles(files))
  const written = await filesOf('same')
  for (const dir of ['Light.ufo', 'Bold.ufo']) {
    expect(skippedIn(written[`${dir}/lib.plist`])).toEqual(['_part'])
    expect(written[`${dir}/glyphs/_part.glif`]).toContain('=A+10')
    expect(written[`${dir}/glyphs/_part.glif`]).toContain('org.example.other')
    expect(written[`${dir}/glyphs/A.glif`]).not.toContain('<lib>')
  }
  expect(parseDesignspace(written['Font.designspace']).lib).toEqual({
    'public.skipExportGlyphs': ['_part'],
  })
})

it('leaves masters that disagree alone', async () => {
  const other = { [`${PREFIX}category`]: 'Mark' }
  await save(
    'disagree',
    await importFiles({ ...twoMasters(), ...ufo('Bold.ufo', '', other) })
  )
  const files = await filesOf('disagree')
  expect(files['Light.ufo/glyphs/_part.glif']).toContain('Letter')
  expect(files['Bold.ufo/glyphs/_part.glif']).toContain('Mark')
  expect(files['Bold.ufo/glyphs/_part.glif']).not.toContain('Component')
  expect(skippedIn(files['Bold.ufo/lib.plist'])).toBeUndefined()
})

it('writes a change to every master', async () => {
  await save('changed', await importFiles(twoMasters()))
  await editGlyph('changed', '_part', {
    category: 'Mark',
    leftMetricsKey: null,
    export: true,
  })
  await editGlyph('changed', 'dotcomb', { export: false })
  const files = await filesOf('changed')
  for (const dir of ['Light.ufo', 'Bold.ufo']) {
    const text = files[`${dir}/glyphs/_part.glif`]
    expect(text).toContain(
      `<key>${PREFIX}category</key>\n      <string>Mark</string>`
    )
    expect(text).not.toContain('glyph.leftMetricsKey')
    expect(text).toContain('layer.leftMetricsKey')
    expect(skippedIn(files[`${dir}/lib.plist`])).toEqual(['dotcomb'])
  }
  const { lib } = parseDesignspace(files['Font.designspace'])
  expect(lib).toEqual({ 'public.skipExportGlyphs': ['dotcomb'] })
  const { fontData } = await importFiles(files)
  expect(fontData.glyphs._part).toMatchObject({
    export: true,
    category: 'Mark',
    leftMetricsKey: null,
  })
  expect(fontData.glyphs.dotcomb.export).toBe(false)
})

it('keeps names of the list it does not know, and drops deleted glyphs', async () => {
  const names = ['zz.other', '_part', 'A.BRACKET.600']
  const { fontData, ...rest } = await importFiles(twoMasters(list(names)))
  delete fontData.glyphs._part
  await save('deleted', { fontData, ...rest })
  const files = await filesOf('deleted')
  const left = ['zz.other', 'A.BRACKET.600']
  expect(skippedIn(files['Light.ufo/lib.plist'])).toEqual(left)
  expect(parseDesignspace(files['Font.designspace']).lib).toEqual({
    'public.skipExportGlyphs': left,
  })
})

it('reads the fields of a project that older versions stored', async () => {
  await save('stored', await importFiles(twoMasters()))
  const before = await filesOf('stored')
  await forgetFields('stored')
  const stored = (await loadKumikoProjectRecord('stored'))!
  const state = { syncDirty: stored.syncDirty, updatedAt: stored.updatedAt }
  expect(await filesOf('stored')).toEqual(before)

  const draft = await loadProjectDraftMetadata('stored')
  expect(draft!.fontData!.glyphs._part).toMatchObject(PART_FIELDS)
  expect(draft!.fontData!.glyphs.A.export).toBe(true)
  expect(await filesOf('stored')).toEqual(before)
  const { syncDirty, updatedAt } = (await loadKumikoProjectRecord('stored'))!
  expect({ syncDirty, updatedAt }).toEqual(state)

  await editGlyph('stored', '_part', { export: true })
  expect(await loadProjectDraftMetadata('stored')).toMatchObject({
    fontData: { glyphs: { _part: { export: true } } },
  })
  expect(skippedIn((await filesOf('stored'))['Bold.ufo/lib.plist'])).toEqual([])
})

const GLYPHS = `{
.appVersion = "3260";
.formatVersion = 3;
axes = ( { name = Weight; tag = wght; } );
familyName = Test;
fontMaster = (
{ axesValues = ( 100 ); id = "m-1"; name = Light; },
{ axesValues = ( 700 ); id = "m-2"; name = Bold; }
);
glyphs = (
{ glyphname = A; unicode = 65; layers = (
{ layerId = "m-1"; width = 500; }, { layerId = "m-2"; width = 500; } ); },
{ glyphname = "_part"; category = Letter; subCategory = Component; export = 0; leftMetricsKey = "=A"; layers = (
{ layerId = "m-1"; width = 500; }, { layerId = "m-2"; width = 500; },
{ associatedMasterId = "m-1"; attributes = { axisRules = ( { min = 400; } ); }; layerId = "b-1"; name = "[400]"; width = 520; } ); }
);
unitsPerEm = 1000;
}`

it('takes the fields of a Glyphs file along to UFO', async () => {
  const project = await importGlyphsFile(new File([GLYPHS], 'T.glyphs'))
  await save('glyphs', project)
  const files = await filesOf('glyphs')
  const path = Object.keys(files).find((name) => name.endsWith('.designspace'))!
  const { lib, rules } = parseDesignspace(files[path])
  const substitute = rules![0].substitutions[0].with
  const names = ['_part', substitute].sort()
  expect(lib).toEqual({ 'public.skipExportGlyphs': names })
  expect(skippedIn(files['Light.ufo/lib.plist'])).toEqual(names)
  expect(skippedIn(files['Bold.ufo/lib.plist'])).toEqual(names)

  const { fontData } = await importFiles(files)
  expect(fontData.glyphs._part).toMatchObject({
    ...PART_FIELDS,
    leftMetricsKey: project.fontData.glyphs._part.leftMetricsKey,
  })
})

it('adds no list where every glyph is exported', async () => {
  const { fontData, ...rest } = await importFiles(ufo('Font.ufo'))
  await save('all', { fontData, ...rest })
  const files = await filesOf('all')
  expect(libOf(files['Font.ufo/lib.plist'])).not.toHaveProperty(
    'public.skipExportGlyphs'
  )
})

it('keeps the lib of a designspace', () => {
  const lib = {
    'public.fontInfo': { ascender: 880 },
    'com.github.googlei18n.ufo2ft.featureWriters': ['a & b'],
  }
  const text = serializeDesignspace(
    undefined,
    [],
    undefined,
    undefined,
    undefined,
    lib
  )
  expect(parseDesignspace(text).lib).toEqual(lib)
  expect(serializeDesignspace(undefined, [])).not.toContain('<lib>')
})
