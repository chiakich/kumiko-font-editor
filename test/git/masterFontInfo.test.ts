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

const { plist } = await import('./collaborationHarness')
const { BASE, setup } = await import('./multiMasterHarness')

beforeEach(resetRemote)

const LIGHT = 'Light.ufo/fontinfo.plist'
const BOLD = 'Bold.ufo/fontinfo.plist'

const info = (style: string, xHeight: number, weight: number, extra = '') =>
  plist(
    `<dict>
    <key>ascender</key><integer>880</integer>
    <key>familyName</key><string>Test</string>
    <key>openTypeOS2WeightClass</key><integer>${weight}</integer>
    <key>styleName</key><string>${style}</string>
    <key>unitsPerEm</key><integer>1000</integer>
    <key>xHeight</key><integer>${xHeight}</integer>${extra}
  </dict>`
  )

const FILES = {
  ...BASE,
  [LIGHT]: info('Light', 480, 300),
  [BOLD]: info(
    'Bold',
    520,
    700,
    '<key>openTypeOS2Panose</key><array><integer>2</integer></array>'
  ),
}

it('keeps what each master says about itself', async () => {
  const project = await setup('unedited', {}, FILES)
  await project.setWidth('A', 'Light', 640)
  // Kerning, features and settings all send the font info along.
  await saveKumikoProjectRecord({
    ...(await loadKumikoProjectRecord('unedited'))!,
    syncDirty: 1,
  })
  const sent = await project.filesAt(await project.send())
  expect(sent[LIGHT]).toBe(FILES[LIGHT])
  expect(sent[BOLD]).toBe(FILES[BOLD])
})

it('writes an edited value to every master, and only that', async () => {
  const project = await setup('edited', {}, FILES)
  const record = (await loadKumikoProjectRecord('edited'))!
  await saveKumikoProjectRecord({
    ...record,
    syncDirty: 1,
    updatedAt: record.updatedAt + 1,
    fontInfo: { ...record.fontInfo!, designer: 'Someone' },
  })
  const sent = await project.filesAt(await project.send())
  for (const [path, xHeight, weight] of [
    [LIGHT, 480, 300],
    [BOLD, 520, 700],
  ] as const) {
    expect(sent[path]).toContain('<string>Someone</string>')
    expect(sent[path]).toContain(`<integer>${xHeight}</integer>`)
    expect(sent[path]).toContain(`<integer>${weight}</integer>`)
  }
})

const edit = async (projectId: string, designer: string) => {
  const record = (await loadKumikoProjectRecord(projectId))!
  await saveKumikoProjectRecord({
    ...record,
    syncDirty: 1,
    updatedAt: record.updatedAt + 1,
    fontInfo: { ...record.fontInfo!, designer },
  })
}

it('keeps an edit that was sent when only one master is pulled', async () => {
  const project = await setup('pulled', {}, FILES)
  await edit('pulled', 'First')
  const sent = await project.send()
  const files = await project.filesAt(sent)
  heads.set(
    'owner/repo:main',
    await project.commit({ [LIGHT]: files[LIGHT]!.replace('880', '900') }, sent)
  )
  await project.pull()
  const again = await project.filesAt(await project.send())
  expect(again[BOLD]).toBe(files[BOLD])
  expect(again[LIGHT]).toContain('<integer>900</integer>')

  await edit('pulled', 'Second')
  const last = await project.filesAt(await project.send())
  for (const path of [LIGHT, BOLD]) {
    expect(last[path]).toContain('<string>Second</string>')
    expect(last[path]).not.toContain('<string>First</string>')
  }
})

it('reads the settings of the project from the default master', async () => {
  const boldFirst = Object.fromEntries(
    Object.entries(FILES).sort(([left], [right]) => (left < right ? -1 : 1))
  )
  const project = await setup('order', {}, boldFirst)
  const before = (await loadKumikoProjectRecord('order'))!
  heads.set(
    'owner/repo:main',
    await project.commit(
      { [BOLD]: FILES[BOLD]!.replace('700', '800') },
      project.base
    )
  )
  await project.pull()
  const after = (await loadKumikoProjectRecord('order'))!
  expect(after.sourceData!.ufo!.ufos![0]!.relativePath).toBe('Bold.ufo')
  expect(after.fontInfo).toEqual(before.fontInfo)
  expect(after.lineMetricsHorizontalLayout).toEqual(
    before.lineMetricsHorizontalLayout
  )
  await project.setWidth('A', 'Light', 640)
  const sent = await project.filesAt(await project.send())
  expect(sent[LIGHT]).toBe(FILES[LIGHT])
  expect(sent[BOLD]).toContain('<integer>800</integer>')
})
