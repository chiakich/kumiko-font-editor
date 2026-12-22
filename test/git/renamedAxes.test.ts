import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'
import {
  renameAxisKeys,
  renameLayerAxes,
  type RenamedAxes,
} from '@/font/renameAxes'
import { parseDesignspace } from '@/lib/fontFormats/designspace'
import { buildKumikoUfoExportManifest } from '@/lib/github/sync/kumikoUfoSync'
import {
  loadKumikoProjectRecord,
  saveKumikoGlyphRecord,
  saveKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import { heads, resetRemote } from './fakeRemote'

vi.mock('@/lib/git/remote', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/git/remote')>()),
  ...(await import('./fakeRemote')),
}))

const { listing } = await import('./collaborationHarness')
const { BASE, MASTERS, fileMap, glif, setup } =
  await import('./multiMasterHarness')

beforeEach(resetRemote)

const place = (weight: number, width: number) =>
  `<location><dimension name="Weight" xvalue="${weight}"/><dimension name="Width" xvalue="${width}"/></location>`

const DESIGNSPACE = `<designspace format="4.1"><axes><axis tag="wght" name="Weight" minimum="100" default="100" maximum="700"/><axis tag="wdth" name="Width" minimum="50" default="100" maximum="200"/></axes><rules><rule name="A.x"><conditionset><condition name="Width" minimum="150"/></conditionset><sub name="A" with="A.bracket.x"/></rule></rules><sources><source filename="Light.ufo" name="Light">${place(100, 100)}</source><source filename="Bold.ufo" name="Bold">${place(700, 100)}</source><source filename="Gone.ufo" name="Gone">${place(100, 200)}</source></sources></designspace>`

const FILES: Record<string, string> = {
  ...BASE,
  'Font.designspace': DESIGNSPACE,
  ...Object.fromEntries(
    MASTERS.flatMap((ufo, master) => [
      [`${ufo}/glyphs/A_.bracket.x.glif`, glif('A.bracket.x', 111 + master)],
      [
        `${ufo}/glyphs/contents.plist`,
        fileMap({
          A: 'A.glif',
          B: 'B.glif',
          C: 'C.glif',
          D: 'D.glif',
          'A.bracket.x': 'A_.bracket.x.glif',
        }),
      ],
    ])
  ),
}

type Project = Awaited<ReturnType<typeof setup>>

const rename = async (id: string, project: Project, renamed: RenamedAxes) => {
  const record = (await loadKumikoProjectRecord(id))!
  await saveKumikoProjectRecord({
    ...record,
    syncDirty: 1,
    updatedAt: record.updatedAt + 1,
    axes: {
      ...record.axes!,
      axes: record.axes!.axes.map((axis) => ({
        ...axis,
        name: renamed[axis.name] ?? axis.name,
      })),
    },
    sources: Object.fromEntries(
      Object.entries(record.sources!).map(([sourceId, source]) => [
        sourceId,
        { ...source, location: renameAxisKeys(source.location, renamed) },
      ])
    ),
  })
  const glyph = (await project.glyphs()).get('A')!
  await saveKumikoGlyphRecord({
    ...glyph,
    syncDirty: 1,
    updatedAt: glyph.updatedAt + 1,
    layers: renameLayerAxes(glyph.layers, renamed),
  })
}

const axisUse = async (id: string, project: Project) => {
  const record = (await loadKumikoProjectRecord(id))!
  const { layers } = (await project.glyphs()).get('A')!
  return {
    axes: record.axes!.axes.map(({ name }) => name),
    brackets: Object.values(layers).flatMap(
      ({ bracketAxisRules }) => bracketAxisRules ?? []
    ),
  }
}

const read = (files: Record<string, string>) => {
  const { rules, sources } = parseDesignspace(files['Font.designspace']!)
  return {
    conditions: rules!.map(({ conditions }) => conditions),
    gone: sources.find(({ name }) => name === 'Gone')!.location,
  }
}

it('follow another version in the layers of the glyphs too', async () => {
  const project = await setup('switch', {}, FILES)
  await rename('switch', project, { Width: 'Breite' })
  const sent = await project.filesAt(await project.send())
  expect(read(sent)).toEqual({
    conditions: [{ Breite: { minimum: 150 } }],
    gone: { Weight: 100, Breite: 200 },
  })
  await project.switchTo('main', false)
  expect(await axisUse('switch', project)).toEqual({
    axes: ['Weight', 'Width'],
    brackets: [{ Width: { min: 150 } }, { Width: { min: 150 } }],
  })
  const { designspace } = await buildKumikoUfoExportManifest('switch')
  expect(read({ 'Font.designspace': designspace!.text })).toEqual({
    conditions: [{ Width: { minimum: 150 } }],
    gone: { Weight: 100, Width: 200 },
  })
})

it('take over new names from upstream', async () => {
  const project = await setup('pull', {}, FILES)
  heads.set(
    'owner/repo:main',
    await project.commit(
      { 'Font.designspace': DESIGNSPACE.replaceAll('"Width"', '"Breite"') },
      project.base
    )
  )
  await project.pull()
  expect(await axisUse('pull', project)).toEqual({
    axes: ['Weight', 'Breite'],
    brackets: [{ Breite: { min: 150 } }, { Breite: { min: 150 } }],
  })
})

it('stay apart when two names are swapped and sent more than once', async () => {
  const project = await setup('swap', {}, FILES)
  await rename('swap', project, { Width: 'Weight', Weight: 'Width' })
  const expected = {
    conditions: [{ Weight: { minimum: 150 } }],
    gone: { Width: 100, Weight: 200 },
  }
  expect(read(await project.filesAt(await project.send()))).toEqual(expected)
  await project.setWidth('A', 'Light', 777)
  expect(read(await project.filesAt(await project.send()))).toEqual(expected)
})

const BRACE_UFO = 'A-mid.brace.ufo'

const BRACE_FILES: Record<string, string> = {
  ...BASE,
  'Font.designspace': DESIGNSPACE.replace(/<rules>.*<\/rules>/, '').replace(
    /<source filename="Gone.*?<\/source>/,
    `<source filename="${BRACE_UFO}" name="Mid">${place(400, 150)}</source>`
  ),
  ...Object.fromEntries(
    ['metainfo.plist', 'fontinfo.plist', 'layercontents.plist'].map((name) => [
      `${BRACE_UFO}/${name}`,
      BASE[`Light.ufo/${name}`],
    ])
  ),
  [`${BRACE_UFO}/bg/contents.plist`]: listing([]),
  [`${BRACE_UFO}/glyphs/contents.plist`]: listing(['A']),
  [`${BRACE_UFO}/glyphs/A.glif`]: glif('A', 550),
}

const listBraces = async (project: Project, glyphId: string) =>
  Object.values((await project.glyphs()).get(glyphId)!.layers).flatMap(
    ({ braceLocation, metrics }) =>
      braceLocation ? [{ ...braceLocation, advance: metrics.width }] : []
  )

const listSourceLocations = (files: Record<string, string>) =>
  parseDesignspace(files['Font.designspace']!).sources.map(
    ({ location }) => location
  )

it('leave brace layers in the file of their location before they are sent', async () => {
  const project = await setup('brace', {}, BRACE_FILES)
  await rename('brace', project, { Width: 'Breite' })
  const glyph = (await project.glyphs()).get('B')!
  await saveKumikoGlyphRecord({
    ...glyph,
    syncDirty: 1,
    updatedAt: glyph.updatedAt + 1,
    layerOrder: [...glyph.layerOrder!, 'own'],
    layers: {
      ...glyph.layers,
      own: {
        ...Object.values(glyph.layers)[0],
        id: 'own',
        name: 'own',
        type: 'brace',
        braceLocation: { Weight: 400, Breite: 150 },
        sourceData: null,
      },
    },
  })
  const files = await project.filesAt(await project.send())
  expect(files[`${BRACE_UFO}/glyphs/B.glif`]).toBeDefined()
})

it.each([
  { id: 'named', renamed: { Width: 'Breite' } },
  { id: 'swapped', renamed: { Width: 'Weight', Weight: 'Width' } },
])(
  'are used for brace files that are pulled ($id)',
  async ({ id, renamed }) => {
    const project = await setup(id, {}, BRACE_FILES)
    await rename(id, project, renamed)
    heads.set(
      'owner/repo:main',
      await project.commit(
        {
          [`${BRACE_UFO}/glyphs/contents.plist`]: listing(['A', 'B']),
          [`${BRACE_UFO}/glyphs/A.glif`]: glif('A', 560),
          [`${BRACE_UFO}/glyphs/B.glif`]: glif('B', 570),
        },
        project.base
      )
    )
    await project.pull({ [`${BRACE_UFO}/glyphs/A.glif`]: 'takeRemote' })
    const at = renameAxisKeys({ Weight: 400, Width: 150 }, renamed)
    expect(await listBraces(project, 'A')).toEqual([{ ...at, advance: 560 }])
    expect(await listBraces(project, 'B')).toEqual([{ ...at, advance: 570 }])
    const sent = await project.filesAt(await project.send())
    expect(listSourceLocations(sent)).toEqual([
      renameAxisKeys({ Weight: 100, Width: 100 }, renamed),
      renameAxisKeys({ Weight: 700, Width: 100 }, renamed),
      at,
    ])
  }
)
