import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'
import {
  loadKumikoProjectRecord,
  saveKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import { plist } from './collaborationHarness'
import { resetRemote } from './fakeRemote'

vi.mock('@/lib/git/remote', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/git/remote')>()),
  ...(await import('./fakeRemote')),
}))

const { BASE, designspace, setup } = await import('./multiMasterHarness')

beforeEach(resetRemote)

const kerning = (value: number) =>
  plist(
    `<dict><key>A</key><dict><key>B</key><integer>${value}</integer></dict></dict>`
  )

it('sends the kerning of a master that has a layer at another position', async () => {
  const files: Record<string, string> = {
    ...BASE,
    'Light.ufo/kerning.plist': kerning(-10),
    'Bold.ufo/kerning.plist': kerning(-30),
    'Font.designspace': designspace(700).replace(
      '</sources>',
      ['Light', 'Bold']
        .map(
          (ufo, index) =>
            `<source filename="${ufo}.ufo" name="mid${index}" layer="public.background"><location><dimension name="Weight" xvalue="${300 + index * 100}"/></location></source>`
        )
        .join('') + '</sources>'
    ),
  }
  const project = await setup('layers', {}, files)
  const record = (await loadKumikoProjectRecord('layers'))!
  const change = (pairs: typeof record.kerningPairs) =>
    pairs!.map((pair) => ({ ...pair, value: pair.value - 1 }))
  await saveKumikoProjectRecord({
    ...record,
    syncDirty: 1,
    kerningPairs: change(record.kerningPairs),
    kerningPairsByMaster: {
      ...record.kerningPairsByMaster,
      Bold: change(record.kerningPairsByMaster!.Bold),
    },
  })
  const sent = await project.filesAt(await project.send())
  expect(sent['Light.ufo/kerning.plist']).toContain('<integer>-11</integer>')
  expect(sent['Bold.ufo/kerning.plist']).toContain('<integer>-31</integer>')
})
