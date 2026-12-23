import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'
import {
  loadKumikoProjectRecord,
  saveKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import { heads, resetRemote } from './fakeRemote'

vi.mock('@/lib/git/remote', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/git/remote')>()),
  ...(await import('./fakeRemote')),
}))

const { BASE, setup } = await import('./multiMasterHarness')

beforeEach(resetRemote)

const PATH = 'Font.designspace'
const source = (name: string, italic: number) =>
  `<source filename="${name}.ufo" name="${name}"><location><dimension name="Weight" xvalue="100"/><dimension name="Italic" xvalue="${italic}"/></location></source>`
const designspace = (maximum: number) =>
  `<designspace format="5.0"><axes><axis tag="wght" name="Weight" minimum="100" default="100" maximum="${maximum}"/><axis tag="ital" name="Italic" values="0 1" default="0"/></axes><sources>${source('Light', 0)}${source('Bold', 1)}</sources></designspace>`

// As older versions read the axis.
const setupOlder = async (projectId: string) => {
  const files = { ...BASE, [PATH]: designspace(700) }
  const project = await setup(projectId, {}, files)
  const record = (await loadKumikoProjectRecord(projectId))!
  const [weight, { values, ...italic }] = record.axes!.axes
  expect(values).toEqual([0, 1])
  const older = {
    ...record,
    axes: {
      ...record.axes!,
      axes: [weight, { ...italic, minValue: 0, maxValue: 0 }],
    },
  }
  await saveKumikoProjectRecord(older)
  return { project, older, files }
}

it('does not send the axis as older versions read it', async () => {
  const { project, older, files } = await setupOlder('send')
  await saveKumikoProjectRecord({
    ...older,
    syncDirty: 1,
    fontInfo: { ...older.fontInfo, copyright: 'New' },
  })
  const sent = await project.filesAt(await project.send())
  expect(
    Object.keys(sent)
      .sort()
      .filter(
        (path) => sent[path] !== (files as Record<string, string | null>)[path]
      )
  ).toEqual(['Bold.ufo/fontinfo.plist', 'Light.ufo/fontinfo.plist'])
})

it('takes a change of the axes from others', async () => {
  const { project } = await setupOlder('pull')
  heads.set(
    'owner/repo:main',
    await project.commit({ [PATH]: designspace(900) }, project.base)
  )
  await project.pull()
  const { axes } = (await loadKumikoProjectRecord('pull'))!
  expect(axes!.axes[0].maxValue).toBe(900)
  expect(axes!.axes[1]).toMatchObject({ maxValue: 1, values: [0, 1] })
})

it('gives an older project its values with any pull', async () => {
  const { project } = await setupOlder('heal')
  heads.set(
    'owner/repo:main',
    await project.commit({ 'README.md': 'New' }, project.base)
  )
  await project.pull()
  const { axes } = (await loadKumikoProjectRecord('heal'))!
  expect(axes!.axes[1]).toMatchObject({ maxValue: 1, values: [0, 1] })
})

it('sends a new tag of the axis without deleting its values', async () => {
  const { project, older } = await setupOlder('tag')
  const [weight, italic] = older.axes.axes
  await saveKumikoProjectRecord({
    ...older,
    syncDirty: 1,
    axes: { ...older.axes, axes: [weight, { ...italic, tag: 'ITAL' }] },
  })
  const sent = await project.filesAt(await project.send())
  expect(sent[PATH]).toMatch(/tag="ITAL"[^>]*values="0 1"/)
})
