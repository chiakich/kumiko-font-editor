import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'
import { listDesignspaceCandidates } from '@/lib/fontFormats/ufoFormat'
import {
  loadKumikoProjectRecord,
  saveKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import { resetRemote } from './fakeRemote'

vi.mock('@/lib/git/remote', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/git/remote')>()),
  ...(await import('./fakeRemote')),
}))

const { BASE, setup } = await import('./multiMasterHarness')

beforeEach(resetRemote)

const source = (name: string, position: number) =>
  `<source filename="${name}.ufo" name="${name}"><location><dimension name="Weight" xvalue="${position}"/></location></source>`

it('finds the default master of an axis with a map', async () => {
  const features = 'feature ss01 { sub A by B; } ss01;\n'
  const files: Record<string, string> = {
    ...BASE,
    'Light.ufo/features.fea': features,
    'Font.designspace': `<designspace format="4.1"><axes><axis tag="wght" name="Weight" minimum="100" default="300" maximum="700"><map input="100" output="20"/><map input="300" output="60"/><map input="700" output="180"/></axis></axes><sources>${source('Bold', 180)}${source('Light', 60)}</sources></designspace>`,
  }
  const [candidate] = listDesignspaceCandidates(
    Object.entries(files).map(([relativePath, text]) => ({
      relativePath,
      text,
    }))
  )
  expect(candidate.hasDefaultSource).toBe(true)

  const project = await setup('mapped', {}, files)
  const record = (await loadKumikoProjectRecord('mapped'))!
  expect(record.openTypeFeatures?.features).toHaveLength(1)
  expect(Object.keys(record.kerningPairsByMaster ?? {})).toEqual(['Bold'])
  await saveKumikoProjectRecord({
    ...record,
    unitsPerEm: 2000,
    syncDirty: 1,
  })
  const sent = await project.filesAt(await project.send())
  expect(sent['Light.ufo/features.fea']).toBe(features)
})

it('completes the map of an axis with a new range, and only then', async () => {
  const files: Record<string, string> = {
    ...BASE,
    'Font.designspace': `<designspace format="4.1"><axes><axis tag="wght" name="Weight" minimum="200" default="300" maximum="700"><map input="300" output="60"/><map input="700" output="180"/></axis></axes><sources>${source('Light', 60)}${source('Bold', 180)}</sources></designspace>`,
  }
  const project = await setup('map-ends', {}, files)
  const record = (await loadKumikoProjectRecord('map-ends'))!
  await saveKumikoProjectRecord({ ...record, unitsPerEm: 2000, syncDirty: 1 })
  const untouched = await project.filesAt(await project.send())
  expect(untouched['Font.designspace']).toBe(files['Font.designspace'])

  const sent = (await loadKumikoProjectRecord('map-ends'))!
  sent.axes!.axes[0].maxValue = 740
  await saveKumikoProjectRecord({ ...sent, syncDirty: 1 })
  const { 'Font.designspace': text } = await project.filesAt(
    await project.send()
  )
  const map = text.matchAll(/<map input="(.+?)" output="(.+?)"/g)
  expect([...map].map(([, user, design]) => [user, design])).toEqual([
    ['200', '-40'],
    ['300', '60'],
    ['700', '180'],
    ['740', '220'],
  ])
})
