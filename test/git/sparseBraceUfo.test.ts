import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'
import { parseDesignspace } from '@/lib/fontFormats/designspace'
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

const { BASE, MASTERS, NAMES, glif, setup } =
  await import('./multiMasterHarness')
const { listing } = await import('./collaborationHarness')

beforeEach(resetRemote)

const MID = 'A-mid.brace.ufo'
const FILES: Record<string, string> = {
  ...BASE,
  ...Object.fromEntries(
    MASTERS.map((ufo) => [
      `${ufo}/glyphs/A.glif`,
      BASE[`${ufo}/glyphs/A.glif`]!.replace(
        '<outline>',
        '<unicode hex="0041"/><outline>'
      ),
    ])
  ),
  ...Object.fromEntries(
    ['metainfo.plist', 'fontinfo.plist', 'layercontents.plist'].map((name) => [
      `${MID}/${name}`,
      BASE[`Light.ufo/${name}`]!,
    ])
  ),
  [`${MID}/bg/contents.plist`]: listing([]),
  [`${MID}/glyphs/contents.plist`]: listing(['A']),
  [`${MID}/glyphs/A.glif`]: glif('A', 550),
  'Font.designspace': BASE['Font.designspace']!.replace(
    '</sources>',
    `<source filename="${MID}" name="Mid"><location><dimension name="Weight" xvalue="400"/></location></source></sources>`
  ),
}

const glyphFiles = (files: Record<string, string>) =>
  Object.keys(files).filter((path) => /^A-.*\.glif$/.test(path))

it('only holds the glyphs that have a brace layer there', async () => {
  const project = await setup('sparse', {}, FILES)
  await project.setWidth('A', 'Light', 510)
  await project.setWidth('B', 'Light', 520)
  await saveKumikoProjectRecord({
    ...(await loadKumikoProjectRecord('sparse'))!,
    title: 'Renamed',
    syncDirty: 1,
  })
  const sent = await project.filesAt(await project.send())
  expect(sent['Light.ufo/glyphs/B.glif']).toContain('width="520"')
  expect(glyphFiles(sent)).toEqual([`${MID}/glyphs/A.glif`])
  expect(parseDesignspace(sent['Font.designspace']!).sources).toHaveLength(3)

  await project.setWidth('C', 'Light', 530)
  const next = await project.filesAt(await project.send())
  expect(glyphFiles(next)).toEqual([`${MID}/glyphs/A.glif`])
})

it('is pulled into the brace layer it came from', async () => {
  const project = await setup('pulled', {}, FILES)
  const before = (await project.glyphs()).get('A')!
  heads.set(
    'owner/repo:main',
    await project.commit(
      {
        [`${MID}/glyphs/A.glif`]: glif('A', 560),
        [`${MID}/glyphs/B.glif`]: glif('B', 570),
        [`${MID}/glyphs/contents.plist`]: listing(['A', 'B']),
      },
      project.base
    )
  )
  await project.pull()
  const glyphs = await project.glyphs()
  const { layers, layerOrder, unicodes } = glyphs.get('A')!
  expect({ layerOrder, unicodes }).toEqual({
    layerOrder: before.layerOrder,
    unicodes: ['0041'],
  })
  for (const [layer, width] of [
    [layers.Mid, 560],
    [glyphs.get('B')!.layers.Mid, 570],
  ] as const) {
    expect(layer).toMatchObject({
      type: 'brace',
      associatedMasterId: 'Light',
      braceLocation: { Weight: 400 },
      metrics: { width },
    })
  }
})

it('does not keep a glyph that is gone from every master', async () => {
  const project = await setup('gone', {}, FILES)
  await project.setWidth('C', 'Light', 530)
  const sha = await project.send()
  const names = NAMES.filter((name) => name !== 'D')
  heads.set(
    'owner/repo:main',
    await project.commit(
      Object.fromEntries(
        MASTERS.flatMap((ufo) => [
          [`${ufo}/glyphs/D.glif`, null],
          [`${ufo}/glyphs/contents.plist`, listing(names)],
        ])
      ),
      sha
    )
  )
  await project.pull()
  expect([...(await project.glyphs()).keys()].sort()).toEqual(names)
})

it('takes in a brace layer drawn in Kumiko at its location', async () => {
  const project = await setup('drawn', {}, FILES)
  const glyphs = await project.glyphs()
  const glyph = glyphs.get('C')!
  const drawn = {
    ...glyphs.get('A')!.layers.Mid!,
    id: 'own',
    name: 'own',
    sourceData: undefined,
  }
  await saveKumikoGlyphRecord({
    ...glyph,
    syncDirty: 1,
    layers: { ...glyph.layers, own: drawn },
    layerOrder: [...glyph.layerOrder, 'own'],
  })
  const sha = await project.send()
  const sent = await project.filesAt(sha)
  expect(sent[`${MID}/glyphs/C.glif`]).toContain('width="550"')
  expect(sent[`${MID}/glyphs/contents.plist`]).toContain('<key>C</key>')
  expect(parseDesignspace(sent['Font.designspace']!).sources).toHaveLength(3)

  heads.set(
    'owner/repo:main',
    await project.commit({ [`${MID}/glyphs/C.glif`]: glif('C', 560) }, sha)
  )
  await project.pull()
  const { layers, layerOrder } = (await project.glyphs()).get('C')!
  expect(layerOrder).toEqual([...glyph.layerOrder, 'own'])
  expect(layers.own!.metrics.width).toBe(560)
})
