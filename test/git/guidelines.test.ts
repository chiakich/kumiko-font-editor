import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'
import type { GlyphGuideline } from '@/domain'
import { findGuidelineSource } from '@/font/fontGuidelines'
import { pullFontInfos } from '@/lib/github/sync/pulledMasters'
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

const ODD = `<dict><key>name</key><integer>5</integer><key>y</key><integer>1</integer></dict><string>text</string>`
const resend = async (projectId: string, files: typeof FILES) => {
  const project = await setup(projectId, {}, files)
  const record = (await loadKumikoProjectRecord(projectId))!
  await saveKumikoProjectRecord({ ...record, syncDirty: 1 })
  return project.filesAt(await project.send())
}

it.each([
  [
    'empty',
    info('Light').replace(
      '</string>',
      '</string><key>guidelines</key><array/>'
    ),
  ],
  [
    'text',
    info('Light').replace(
      '</string>',
      '</string><key>guidelines</key><string>x</string>'
    ),
  ],
  ['odd', info('Light', CENTRE + ODD + STEM)],
])('opens and does not change a file with %s guides', async (id, light) => {
  const files = { ...FILES, [LIGHT]: light }
  const sent = await resend(`raw-${id}`, files)
  expect(parseXmlPlist(sent[LIGHT])).toEqual(parseXmlPlist(light))
  expect({ ...sent, [LIGHT]: '' }).toEqual({ ...files, [LIGHT]: '' })
})

it('keeps the raw guides of a master beside a pulled one', async () => {
  const bold = info('Bold', CENTRE + STEM + ODD)
  const light = info('Light', CENTRE + STEM + ODD)
  const project = await setup(
    'own',
    {},
    {
      ...FILES,
      [LIGHT]: light,
      [BOLD]: bold,
    }
  )
  const pulled = light.replace('380', '390')
  heads.set(
    'owner/repo:main',
    await project.commit({ [LIGHT]: pulled }, project.base)
  )
  await project.pull()
  const { ufos } = (await loadKumikoProjectRecord('own'))!.sourceData!.ufo!
  const rawOf = (ufoId: string) =>
    ufos!.find((ufo) => ufo.ufoId === ufoId)!.fontinfoExtra!.guidelines
  const inFile = (text: string) =>
    (parseXmlPlist(text) as Record<string, unknown>).guidelines
  expect(rawOf('Light.ufo')).toEqual(inFile(pulled))
  expect(rawOf('Bold.ufo')).toEqual(inFile(bold))
})

it('sends the guides of a project from before they were read', async () => {
  const project = await setup('old-send', {}, FILES)
  const record = (await loadKumikoProjectRecord('old-send'))!
  for (const source of Object.values(record.sources!)) delete source.guidelines
  await saveKumikoProjectRecord({ ...record, syncDirty: 1 })
  const sent = await project.filesAt(await project.send())
  expect(sent).toEqual(FILES)
})

const SOURCES = `<key>com.kumiko.fontEditor.sources</key><dict>${[
  'Bold',
  'Light',
]
  .map(
    (name) =>
      `<key>${name}</key><dict><key>name</key><string>${name}</string><key>location</key><dict/></dict>`
  )
  .join('')}</dict>`
const ALONE = Object.fromEntries(
  Object.entries(FILES)
    .filter(([path]) => path.startsWith('Light.ufo'))
    .map(([path, text]) => [
      path,
      path.endsWith('lib.plist')
        ? text.replace('<dict>', `<dict>${SOURCES}`)
        : text,
    ])
)

it.each(['new', 'stored'])(
  'finds the master of a UFO opened alone in a %s project',
  async (kind) => {
    const id = `alone-${kind}`
    const project = await setup(id, {}, ALONE)
    if (kind === 'stored') {
      const record = (await loadKumikoProjectRecord(id))!
      for (const source of Object.values(record.sources!)) {
        delete source.guidelines
        delete source.openedUfoId
      }
      await saveKumikoProjectRecord(record)
    }
    const { fontData } = (await loadProjectDraft(id))!
    const [glyph] = Object.values(fontData.glyphs)
    const shown = findGuidelineSource(
      fontData,
      Object.values(glyph.layers!)[0],
      'Bold'
    )!
    expect(shown.id).toBe('Light')
    expect(shown.guidelines).toHaveLength(2)

    const added = { id: 'new', x: 0, y: 700, angle: 0 }
    await editGuides(id, 'Light', (guides) => [...guides, added])
    await editGuides(id, 'Bold', () => [{ ...added, y: 555 }])
    const sent = await project.filesAt(await project.send())
    expect(parseXmlPlist(sent[LIGHT])).toHaveProperty('guidelines.2.y', 700)
    expect(sent[LIGHT]).not.toContain('555')
    // Bold has no file here, so its guide is in the list of masters.
    const lib = sent['Light.ufo/lib.plist']
    expect(lib).toContain('555')
    expect(lib).not.toContain('openedUfoId')

    resetRemote()
    const again = await setup(`${id}-again`, {}, sent)
    expect(await guidesOf(`${id}-again`, 'Bold')).toMatchObject([{ y: 555 }])
    const record = (await loadKumikoProjectRecord(`${id}-again`))!
    await saveKumikoProjectRecord({ ...record, syncDirty: 1 })
    expect(await again.filesAt(await again.send())).toEqual(sent)
  }
)

it.each(['pull', 'quick switch', 'full switch'])(
  'takes the guides of a UFO opened alone after a %s',
  async (way) => {
    const id = `alone-${way}`
    const changed = {
      [LIGHT]: info('Light', CENTRE.replace('380', '999')),
    }
    const project = await setup(id, changed, ALONE)
    if (way === 'pull') {
      heads.set('owner/repo:main', await project.commit(changed, project.base))
      await project.pull()
    } else {
      await project.switchTo('other', way === 'full switch')
    }
    expect(await guidesOf(id, 'Light')).toMatchObject([{ y: 999 }])
    await touch(id, 'Light')
    const sent = await project.filesAt(await project.send())
    expect(sent[LIGHT]).toBe(changed[LIGHT])
  }
)

it.each([true, false])(
  'does not give a master the guides of the first one (changed itself: %s)',
  (isTaken) => {
    const own = { guidelines: [{ y: 380 }] }
    const moved = { guidelines: [{ y: 390 }] }
    const master = { base: own, head: own, former: own, next: own }
    const infos = pullFontInfos(
      [
        { ...master, ufoId: 'Light', isTaken: false },
        { ...master, ufoId: 'Bold', isTaken },
      ],
      moved
    )
    expect(infos.get('Light')).toEqual(moved)
    expect(infos.get('Bold')).toEqual(own)
  }
)
