import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'
import { resolveHeadSha } from '@/lib/git/contentHead'
import {
  deleteKumikoGlyphRecordBatch,
  loadKumikoProjectRecord,
  makeKumikoGlyphKey,
  saveKumikoGlyphRecord,
  saveKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import { heads, resetRemote } from './fakeRemote'

vi.mock('@/lib/git/remote', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/git/remote')>()),
  ...(await import('./fakeRemote')),
}))

const {
  BASE,
  MASTERS,
  designspace,
  fileMap,
  glif,
  inBoth,
  setup,
  summaryOfImport,
} = await import('./multiMasterHarness')

beforeEach(resetRemote)

const rename = async (
  projectId: string,
  project: Awaited<ReturnType<typeof setup>>,
  from: string,
  to: string
) => {
  const glyph = (await project.glyphs()).get(from)!
  await deleteKumikoGlyphRecordBatch([makeKumikoGlyphKey(projectId, from)])
  await saveKumikoGlyphRecord({
    ...glyph,
    glyphId: to,
    name: to,
    syncDirty: 1,
    updatedAt: glyph.updatedAt + 1,
  })
  const record = (await loadKumikoProjectRecord(projectId))!
  await saveKumikoProjectRecord({
    ...record,
    glyphOrder: record.glyphOrder.map((id) => (id === from ? to : id)),
    syncDirty: 1,
  })
}

it.each([
  ['A', 'before a send'],
  ['A', 'after a send'],
  ['D', 'before a send'],
  ['D', 'after a send'],
])('gives %s all of its masters back %s', async (name, when) => {
  const id = `renamed ${name} ${when}`
  const project = await setup(id, {})
  await rename(id, project, name, 'L')
  if (when === 'after a send') await project.send()
  const path = `Bold.ufo/glyphs/${name}.glif`
  const upstream = { [path]: glif(name, 666) }
  heads.set('owner/repo:main', await project.commit(upstream, project.base))
  const before = (await project.summary()).glyphs.L
  await project.pull({ [path]: 'takeRemote' })

  const { glyphs } = await project.summary()
  const expected = { ...BASE, ...upstream }
  expect(glyphs[name]).toEqual((await summaryOfImport(expected)).glyphs[name])
  expect(glyphs.L).toEqual(before)
  const head = await project.filesAt((await resolveHeadSha(project.worktree))!)
  const sent = await project.filesAt(await project.send())
  for (const file of Object.keys(BASE).filter((item) =>
    item.endsWith(`/${name}.glif`)
  )) {
    expect([file, head[file]]).toEqual([file, expected[file]])
    expect([file, sent[file]]).toEqual([file, expected[file]])
  }
  expect((await summaryOfImport(sent)).glyphs).toEqual(glyphs)
})

const path = 'Bold.ufo/glyphs/D.glif'
const upstream = { [path]: glif('D', 666) }

it('gives one with bracket layers all of its masters back', async () => {
  const files = {
    ...BASE,
    'Font.designspace': designspace(700).replace(
      '<sources>',
      '<rules><rule name="x"><conditionset><condition name="Weight" minimum="600"/></conditionset><sub name="D" with="D.x"/></rule></rules><sources>'
    ),
    ...inBoth('glyphs/D_.x.glif', () => glif('D.x', 111)),
    ...inBoth('glyphs/contents.plist', () =>
      fileMap({
        A: 'A.glif',
        B: 'B.glif',
        C: 'C.glif',
        D: 'D.glif',
        'D.x': 'D_.x.glif',
      })
    ),
  }
  const project = await setup('renamed bracket', {}, files)
  await rename('renamed bracket', project, 'D', 'L')
  heads.set('owner/repo:main', await project.commit(upstream, project.base))
  await project.pull({ [path]: 'takeRemote' })

  const { layers } = (await project.glyphs()).get('D')!
  expect(layers.Light?.metrics.width).toBe(500)
  expect(layers.Bold?.metrics.width).toBe(666)
  const sent = await project.filesAt(await project.send())
  expect(sent['Light.ufo/glyphs/D.glif']).toContain('width="500"')
})

it('sends it whole when a new glyph took the old name', async () => {
  const project = await setup('renamed reused', {})
  await rename('renamed reused', project, 'D', 'L')
  await project.send()
  const template = (await project.glyphs()).get('C')!
  await saveKumikoGlyphRecord({
    ...template,
    glyphId: 'D',
    name: 'D',
    syncDirty: 1,
    sourceData: undefined,
  })
  const before = (await project.summary()).glyphs.L
  heads.set('owner/repo:main', await project.commit(upstream, project.base))
  await project.pull({ [path]: 'takeRemote' })

  const sent = await project.filesAt(await project.send())
  const { glyphs } = await summaryOfImport(sent)
  expect(glyphs.L).toEqual(before)
  expect(Object.keys(glyphs.D!.layers)).toHaveLength(MASTERS.length)
})

it('gives all masters back when the history was rewritten', async () => {
  const project = await setup('renamed rewritten', {})
  await project.setWidth('C', 'Light', 501)
  await project.send()
  await rename('renamed rewritten', project, 'D', 'L')
  const rewritten = await project.commit({ ...BASE, ...upstream }, null)
  heads.set('owner/repo:main', rewritten)
  await project.pull({ [path]: 'takeRemote' })

  const { layers } = (await project.glyphs()).get('D')!
  expect(layers.Light?.metrics.width).toBe(500)
  expect(layers.Bold?.metrics.width).toBe(666)
})
