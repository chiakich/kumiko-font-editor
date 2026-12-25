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

const { BASE, glif, lib, NAMES, setup, summaryOfImport } =
  await import('./multiMasterHarness')

beforeEach(resetRemote)

const removeGlyph = async (projectId: string, name: string) => {
  await deleteKumikoGlyphRecordBatch([makeKumikoGlyphKey(projectId, name)])
  const project = (await loadKumikoProjectRecord(projectId))!
  await saveKumikoProjectRecord({
    ...project,
    glyphOrder: project.glyphOrder.filter((id) => id !== name),
    syncDirty: 1,
  })
}

// Only the one file of it changed upstream.
it.each([
  ['A', 'before a send'],
  ['A', 'after a send'],
  ['D', 'before a send'],
  ['D', 'after a send'],
])('comes back whole when %s was deleted %s', async (name, when) => {
  const id = `back ${name} ${when}`
  const production = { A: 'A.prod', D: 'D.prod' }
  const files = {
    ...BASE,
    'Light.ufo/lib.plist': lib(NAMES, production),
    'Bold.ufo/lib.plist': lib(NAMES, production),
  }
  const project = await setup(id, {}, files)
  await removeGlyph(id, name)
  if (when === 'after a send') await project.send()
  const path = `Bold.ufo/glyphs/${name}.glif`
  const upstream = { [path]: glif(name, 666) }
  heads.set('owner/repo:main', await project.commit(upstream, project.base))
  expect(await project.pull()).toMatchObject({ remainingConflicts: 1 })
  expect(await project.pull({ [path]: 'takeRemote' })).toMatchObject({
    remainingConflicts: 0,
  })

  const expected = { ...files, ...upstream }
  expect(await project.summary()).toEqual(await summaryOfImport(expected))
  const head = (await resolveHeadSha(project.worktree))!
  expect(Object.keys(await project.filesAt(head)).sort()).toEqual(
    Object.keys(expected).sort()
  )
  const sent = await project.filesAt(await project.send())
  expect(await summaryOfImport(sent)).toEqual(await summaryOfImport(expected))
  expect(sent[path]).toBe(upstream[path])
})

it('keeps names that were sent to a font without a lib', async () => {
  const files = Object.fromEntries(
    Object.entries(BASE).filter(([path]) => !path.endsWith('/lib.plist'))
  )
  const project = await setup('no lib', {}, files)
  const glyph = (await project.glyphs()).get('A')!
  await saveKumikoGlyphRecord({
    ...glyph,
    production: 'A.prod',
    syncDirty: 1,
    updatedAt: glyph.updatedAt + 1,
  })
  await removeGlyph('no lib', 'D')
  const sent = await project.filesAt(await project.send())
  expect(sent['Light.ufo/lib.plist']).toContain('A.prod')
  const path = 'Bold.ufo/glyphs/D.glif'
  heads.set(
    'owner/repo:main',
    await project.commit({ [path]: glif('D', 666) }, project.base)
  )
  await project.pull({ [path]: 'takeRemote' })
  const head = (await resolveHeadSha(project.worktree))!
  const merged = await project.filesAt(head)
  expect(merged['Light.ufo/lib.plist']).toContain('A.prod')
  expect(merged['Bold.ufo/lib.plist']).toContain('A.prod')
})

it('brings back only the background that was asked for', async () => {
  const project = await setup('backgrounds', {}, BASE)
  const glyph = structuredClone((await project.glyphs()).get('A')!)
  for (const layer of Object.values(glyph.layers)) delete layer.background
  await saveKumikoGlyphRecord({
    ...glyph,
    syncDirty: 1,
    updatedAt: glyph.updatedAt + 1,
  })
  const path = 'Bold.ufo/bg/A.glif'
  heads.set(
    'owner/repo:main',
    await project.commit({ [path]: glif('A', 66) }, project.base)
  )
  await project.pull({ [path]: 'takeRemote' })
  const { layers } = (await project.glyphs()).get('A')!
  expect(layers.Bold!.background?.metrics?.width).toBe(66)
  expect(layers.Light!.background).toBeFalsy()
  const sent = await project.filesAt(await project.send())
  expect(sent[path]).toBeDefined()
  expect(sent['Light.ufo/bg/A.glif']).toBeUndefined()
})

it('stays deleted when that is what was chosen', async () => {
  const project = await setup('gone', {}, BASE)
  await removeGlyph('gone', 'D')
  const path = 'Bold.ufo/glyphs/D.glif'
  heads.set(
    'owner/repo:main',
    await project.commit({ [path]: glif('D', 666) }, project.base)
  )
  await project.pull({ [path]: 'keepLocal' })
  expect((await project.glyphs()).has('D')).toBe(false)
  const sent = Object.keys(await project.filesAt(await project.send()))
  expect(sent.filter((item) => item.endsWith('/D.glif'))).toEqual([])
})

it('takes its production name along, also when that was the last one', async () => {
  const project = await setup('last name', {}, BASE)
  await removeGlyph('last name', 'D')
  const sent = await project.filesAt(await project.send())
  expect(sent['Light.ufo/lib.plist']).not.toContain('D.prod')
  expect(sent['Bold.ufo/lib.plist']).not.toContain('D.prod')
})
