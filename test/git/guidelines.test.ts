import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'
import type { GlyphGuideline } from '@/domain'
import {
  loadKumikoProjectRecord,
  saveKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import { parseXmlPlist } from '@/lib/fontFormats/ufoPlist'
import { loadProjectDraft } from '@/lib/project/projectRepository'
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

const info = (style: string, guides = '') =>
  plist(
    `<dict>
    <key>ascender</key><integer>880</integer>
    <key>familyName</key><string>Test</string>${guides && `<key>guidelines</key><array>${guides}</array>`}
    <key>styleName</key><string>${style}</string>
    <key>unitsPerEm</key><integer>1000</integer>
    <key>xHeight</key><integer>500</integer>
  </dict>`
  )
const CENTRE = `<dict><key>name</key><string>centre [locked]</string><key>y</key><integer>380</integer></dict>`
const STEM = `<dict><key>angle</key><real>82.5</real><key>x</key><integer>10</integer><key>y</key><integer>0</integer></dict>`

// Both masters have the same guides here.
const FILES = {
  ...BASE,
  [LIGHT]: info('Light', CENTRE + STEM),
  [BOLD]: info('Bold', CENTRE + STEM),
}

const editGuides = async (
  projectId: string,
  master: string,
  edit: (guides: GlyphGuideline[]) => GlyphGuideline[]
) => {
  const record = (await loadKumikoProjectRecord(projectId))!
  const source = record.sources![master]
  await saveKumikoProjectRecord({
    ...record,
    syncDirty: 1,
    updatedAt: record.updatedAt + 1,
    sources: {
      ...record.sources,
      [master]: { ...source, guidelines: edit(source.guidelines ?? []) },
    },
  })
}
const guidesOf = async (projectId: string, master: string) =>
  (await loadProjectDraft(projectId))!.fontData.sources![master].guidelines
const touch = (projectId: string, master: string) =>
  editGuides(projectId, master, (guides) => guides)

it('gives each master the guides of its file and writes them back', async () => {
  const project = await setup('same', {}, FILES)
  expect(await guidesOf('same', 'Bold')).toMatchObject([
    { y: 380, angle: 0, name: 'centre', locked: true },
    { x: 10, y: 0, angle: 82.5, locked: false },
  ])
  await touch('same', 'Light')
  const sent = await project.filesAt(await project.send())
  expect(sent).toEqual(FILES)
})

it('changes no file of a font without guides', async () => {
  const files = { ...BASE, [LIGHT]: info('Light'), [BOLD]: info('Bold') }
  const project = await setup('none', {}, files)
  expect(await guidesOf('none', 'Light')).toBeUndefined()
  const record = (await loadKumikoProjectRecord('none'))!
  await saveKumikoProjectRecord({ ...record, syncDirty: 1 })
  expect(await project.filesAt(await project.send())).toEqual(files)
})

it('sends an edited guide of one master only', async () => {
  const project = await setup('edited', {}, FILES)
  await editGuides('edited', 'Light', ([centre, stem]) => [
    { ...centre, y: 372 },
    stem,
  ])
  const sent = await project.filesAt(await project.send())
  expect(parseXmlPlist(sent[LIGHT])).toEqual(
    parseXmlPlist(FILES[LIGHT].replace('380', '372'))
  )
  expect({ ...sent, [LIGHT]: '' }).toEqual({ ...FILES, [LIGHT]: '' })

  await editGuides('edited', 'Light', () => [])
  const last = await project.filesAt(await project.send())
  expect(parseXmlPlist(last[LIGHT])).toEqual(parseXmlPlist(info('Light')))
  expect(last[BOLD]).toBe(FILES[BOLD])
})

it('takes the guides of a pulled master, not of the others', async () => {
  const project = await setup('pulled', {}, FILES)
  heads.set(
    'owner/repo:main',
    await project.commit(
      { [LIGHT]: info('Light', CENTRE.replace('380', '390')) },
      project.base
    )
  )
  await project.pull()
  expect(await guidesOf('pulled', 'Light')).toMatchObject([{ y: 390 }])
  expect(await guidesOf('pulled', 'Bold')).toHaveLength(2)
  await touch('pulled', 'Light')
  const sent = await project.filesAt(await project.send())
  expect(sent[LIGHT]).toBe(info('Light', CENTRE.replace('380', '390')))
  expect(sent[BOLD]).toBe(FILES[BOLD])

  heads.set(
    'owner/repo:main',
    await project.commit(
      { [BOLD]: info('Bold') },
      heads.get('owner/repo:main')!
    )
  )
  await project.pull()
  expect(await guidesOf('pulled', 'Bold')).toBeUndefined()
  expect(await guidesOf('pulled', 'Light')).toHaveLength(1)
})

it('shows the guides of a project from before they were read', async () => {
  await setup('old', {}, FILES)
  const record = (await loadKumikoProjectRecord('old'))!
  for (const source of Object.values(record.sources!)) delete source.guidelines
  await saveKumikoProjectRecord(record)
  expect(await guidesOf('old', 'Light')).toHaveLength(2)
})
