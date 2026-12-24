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

const { BASE, glif, setup, summaryOfImport } =
  await import('./multiMasterHarness')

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
