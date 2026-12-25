import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'
import type { FontData } from '@/domain'
import { createGlyphCopies } from '@/domain/glyphCopy'
import { parseDesignspace } from '@/lib/fontFormats/designspace'
import { parseXmlPlist } from '@/lib/fontFormats/ufoPlist'
import { mergeUfoLib } from '@/lib/git/derivedPlistMerge'
import { saveDraftSnapshot } from '@/lib/project/draftSave'
import {
  loadKumikoProjectRecord,
  saveKumikoGlyphRecord,
  saveKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import { loadProjectDraft } from '@/lib/project/projectRepository'
import { plist } from './collaborationHarness'
import { heads, resetRemote } from './fakeRemote'

vi.mock('@/lib/git/remote', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/git/remote')>()),
  ...(await import('./fakeRemote')),
}))

const { BASE, MASTERS, NAMES, designspace, glif, inBoth, setup } =
  await import('./multiMasterHarness')

beforeEach(resetRemote)

const KEY = 'public.skipExportGlyphs'
const CATEGORY = 'com.schriftgestaltung.Glyphs.category'
const array = (names: string[]) =>
  `<array>${names.map((name) => `<string>${name}</string>`).join('')}</array>`
const lib = (skipped: string[] | null) =>
  plist(
    `<dict><key>public.glyphOrder</key>${array(NAMES)}${skipped ? `<key>${KEY}</key>${array(skipped)}` : ''}<key>org.example.other</key><string>kept</string></dict>`
  )
const designspaceWith = (skipped: string[] | null) =>
  designspace(700).replace(
    '</designspace>',
    skipped
      ? `<lib><dict><key>${KEY}</key>${array(skipped)}<key>org.example.other</key><string>kept</string></dict></lib></designspace>`
      : '</designspace>'
  )
// Kumiko writes the first line this way.
const asWritten = (text: string) =>
  text.replace(
    `<?xml version='1.0' encoding='UTF-8'?>`,
    '<?xml version="1.0" encoding="UTF-8"?>'
  )
const withLib = (name: string, width: number, category: string) =>
  glif(name, width).replace(
    '</glyph>',
    `  <lib>\n    <dict>\n      <key>${CATEGORY}</key>\n      <string>${category}</string>\n    </dict>\n  </lib>\n</glyph>`
  )
const skipping = (names: string[] | null) => ({
  'Font.designspace': designspaceWith(names),
  ...inBoth('lib.plist', () => lib(names)),
})
const FILES = Object.fromEntries(
  Object.entries({
    ...BASE,
    ...skipping(['B', 'other']),
    ...inBoth('glyphs/A.glif', (master) =>
      withLib('A', 500 + master * 100, 'Letter')
    ),
  }).map(([path, text]) => [path, asWritten(text!)])
)
type Project = Awaited<ReturnType<typeof setup>>

const change = async (project: Project, name: string, fields: object) => {
  const glyph = (await project.glyphs()).get(name)!
  await saveKumikoGlyphRecord({
    ...glyph,
    ...fields,
    updatedAt: glyph.updatedAt + 1,
    syncDirty: 1,
  })
  const { projectId } = glyph
  await saveKumikoProjectRecord({
    ...(await loadKumikoProjectRecord(projectId))!,
    syncDirty: 1,
  })
}
const changedFiles = (
  before: Record<string, string>,
  after: Record<string, string>
) =>
  Object.keys(after)
    .filter((path) => after[path] !== before[path])
    .sort()
const skippedIn = (files: Record<string, string>) => [
  ...MASTERS.map(
    (dir) =>
      (parseXmlPlist(files[`${dir}/lib.plist`]) as Record<string, unknown>)[KEY]
  ),
  parseDesignspace(files['Font.designspace']).lib?.[KEY],
]
const exportsOf = async (project: Project) =>
  Object.fromEntries(
    [...(await project.glyphs())].map(([name, glyph]) => [name, glyph.export])
  )

// As older versions stored it.
const makeOld = async (id: string, project: Project) => {
  for (const glyph of (await project.glyphs()).values()) {
    await saveKumikoGlyphRecord({
      ...glyph,
      export: true,
      category: undefined,
      leftMetricsKey: undefined,
    })
  }
  const record = (await loadKumikoProjectRecord(id))!
  delete record.sourceData!.ufo!.areSkippedGlyphsRead
  delete record.sourceData!.ufo!.designspace!.lib
  await saveKumikoProjectRecord(record)
}

it.each(['new', 'old', 'old and opened'])(
  'sends nothing but the edited glyph from a %s project',
  async (age) => {
    const id = `unedited ${age}`
    const project = await setup(id, {}, FILES)
    if (age !== 'new') await makeOld(id, project)
    if (age === 'old and opened') await loadProjectDraft(id)
    await change(project, 'D', {})
    await project.setWidth('D', 'Light', 510)
    await project.setWidth('A', 'Light', 510)
    const files = await project.filesAt(await project.send())
    expect(changedFiles(FILES, files)).toEqual([
      'Light.ufo/glyphs/A.glif',
      'Light.ufo/glyphs/D.glif',
    ])
    expect(files['Light.ufo/glyphs/A.glif']).toBe(
      FILES['Light.ufo/glyphs/A.glif'].replace('width="500"', 'width="510"')
    )
  }
)

it('sends a changed field and nothing else', async () => {
  const project = await setup('changed', {}, FILES)
  await change(project, 'A', { category: 'Mark', export: false })
  await change(project, 'B', { export: true })
  const files = await project.filesAt(await project.send())
  expect(changedFiles(FILES, files)).toEqual([
    'Bold.ufo/glyphs/A.glif',
    'Bold.ufo/lib.plist',
    'Font.designspace',
    'Light.ufo/glyphs/A.glif',
    'Light.ufo/lib.plist',
  ])
  expect(files['Bold.ufo/glyphs/A.glif']).toBe(
    asWritten(withLib('A', 600, 'Mark'))
  )
  expect(skippedIn(files)).toEqual(Array(3).fill(['A', 'other']))
  expect(files['Font.designspace']).toContain('org.example.other')
  // What was sent stays as it is with the next glyph.
  await change(project, 'D', {})
  await project.setWidth('D', 'Light', 510)
  const next = await project.filesAt(await project.send())
  expect(changedFiles(files, next)).toEqual(['Light.ufo/glyphs/D.glif'])
})

it('holds back the export flag with its glyph', async () => {
  const project = await setup('held back', {}, FILES)
  await change(project, 'A', { export: false, category: 'Mark' })
  await change(project, 'D', { export: false })
  await project.setWidth('D', 'Light', 510)
  const held = MASTERS.map((dir) => `${dir}/glyphs/A.glif`)
  const files = await project.filesAt(await project.send(held))
  expect(skippedIn(files)).toEqual(Array(3).fill(['B', 'D', 'other']))
  expect((await loadKumikoProjectRecord('held back'))!.syncDirty).toBe(1)
  const next = await project.filesAt(await project.send())
  expect(skippedIn(next)).toEqual(Array(3).fill(['A', 'B', 'D', 'other']))
})

it.each(['new', 'old'])(
  'takes in what others changed in a %s project',
  async (age) => {
    const project = await setup(`pull ${age}`, {}, FILES)
    if (age === 'old') await makeOld(`pull ${age}`, project)
    const upstream = {
      ...skipping(['C', 'other']),
      'Light.ufo/glyphs/A.glif': withLib('A', 500, 'Mark'),
      'Bold.ufo/glyphs/A.glif': withLib('A', 600, 'Mark'),
    }
    heads.set('owner/repo:main', await project.commit(upstream, project.base))
    await project.pull()
    expect(await exportsOf(project)).toEqual({
      A: true,
      B: true,
      C: false,
      D: true,
    })
    expect((await project.glyphs()).get('A')!.category).toBe('Mark')
  }
)

it.each([true, false])(
  'switches to a branch with other fields',
  async (isFull) => {
    const id = `switch ${isFull}`
    const other = {
      ...skipping(['C', 'other']),
      ...inBoth('glyphs/A.glif', (master) =>
        withLib('A', 500 + master * 100, 'Mark')
      ),
    }
    const project = await setup(id, other, FILES)
    await project.switchTo('other', isFull)
    const there = [
      await exportsOf(project),
      (await project.glyphs()).get('A')!.category,
    ]
    expect(there).toEqual([{ A: true, B: true, C: false, D: true }, 'Mark'])
    const ufo = (await loadKumikoProjectRecord(id))!.sourceData!.ufo!
    expect(ufo.designspace!.lib![KEY]).toEqual(['C', 'other'])
    await project.switchTo('main', isFull)
    const back = [
      await exportsOf(project),
      (await project.glyphs()).get('A')!.category,
    ]
    expect(back).toEqual([{ A: true, B: false, C: true, D: true }, 'Letter'])
  }
)

const withLists = (inUfos: string[] | null, inDesignspace: string[] | null) =>
  Object.fromEntries(
    Object.entries({
      ...BASE,
      ...inBoth('lib.plist', () => lib(inUfos)),
      'Font.designspace': designspaceWith(inDesignspace),
    }).map(([path, text]) => [path, asWritten(text!)])
  )
const addGlyph = async (id: string) => {
  const draft = (await loadProjectDraft(id))!
  const { fontData } = draft
  const [copy] = createGlyphCopies(
    [{ ...structuredClone(fontData!.glyphs.D!), export: true }],
    Object.keys(fontData!.glyphs)
  )
  await saveGlyphs(id, { ...fontData!.glyphs, [copy!.id]: copy! }, [copy!.id])
}
const saveGlyphs = async (
  id: string,
  glyphs: FontData['glyphs'],
  dirtyGlyphIds: string[],
  deletedGlyphIds: string[] = []
) => {
  const fontData = (await loadProjectDraft(id))!.fontData!
  await saveDraftSnapshot({
    projectId: id,
    projectTitle: 'Font',
    fontData: { ...fontData, glyphs, glyphOrder: Object.keys(glyphs) },
    dirtyGlyphIds,
    deletedGlyphIds,
    projectQueued: true,
    glyphEditTimes: {},
    selectedLayerId: null,
  })
}

// The designspace's list was not stored, so an older project was read by the
// lists of its UFOs.
it.each([
  [['C'], 'opened'],
  [['C'], 'opened and pulled'],
  [['C'], 'pulled'],
  [[], 'opened'],
  [[], 'opened and pulled'],
  [['B', 'C'], 'pulled'],
])(
  'keeps the list %j of the designspace apart from another in the UFOs: %s',
  async (inDesignspace, how) => {
    const id = `differing ${inDesignspace.join('')} ${how}`
    const files = withLists(['B'], inDesignspace)
    const project = await setup(id, {}, files)
    await makeOld(id, project)
    if (how.startsWith('opened')) await loadProjectDraft(id)
    if (how.endsWith('pulled')) {
      const upstream = { 'Light.ufo/glyphs/C.glif': glif('C', 777) }
      heads.set('owner/repo:main', await project.commit(upstream, project.base))
      await project.pull()
      expect(await exportsOf(project)).toEqual(
        Object.fromEntries(
          NAMES.map((name) => [name, !inDesignspace.includes(name)])
        )
      )
    }
    await addGlyph(id)
    const sent = await project.filesAt(await project.send())
    expect(skippedIn(sent)).toEqual([['B'], ['B'], inDesignspace])
  }
)

it.each(['rename', 'delete', 'hide'])(
  'gives a designspace without a list none after a %s',
  async (action) => {
    const id = `no list ${action}`
    const project = await setup(id, {}, withLists(['A', 'C'], null))
    const { A, ...others } = (await loadProjectDraft(id))!.fontData!.glyphs
    if (action === 'hide') {
      const glyphs = { A: A!, ...others, D: { ...others.D!, export: false } }
      await saveGlyphs(id, glyphs, ['D'])
    } else {
      const renamed = { ...A!, id: 'N', name: 'N' }
      const isRenamed = action === 'rename'
      await saveGlyphs(
        id,
        isRenamed ? { ...others, N: renamed } : others,
        isRenamed ? ['N'] : [],
        ['A']
      )
    }
    const sent = await project.filesAt(await project.send())
    const expected = {
      rename: ['C', 'N'],
      delete: ['C'],
      hide: ['A', 'C', 'D'],
    }
    const names = expected[action as keyof typeof expected]
    expect(skippedIn(sent)).toEqual([names, names, undefined])
    expect((await exportsOf(project)).C).toBe(false)
  }
)

it('starts a list everywhere where there was none', async () => {
  const project = await setup('first', {}, withLists(null, null))
  await change(project, 'A', { export: false })
  const files = await project.filesAt(await project.send())
  expect(skippedIn(files)).toEqual(Array(3).fill(['A']))
  await change(project, 'D', {})
  await project.setWidth('D', 'Light', 510)
  const next = await project.filesAt(await project.send())
  expect(changedFiles(files, next)).toEqual(['Light.ufo/glyphs/D.glif'])
})

it('sends what was hidden after an empty list was read', async () => {
  const id = 'empty list'
  const project = await setup(id, {}, withLists([], null))
  await makeOld(id, project)
  await loadProjectDraft(id)
  await change(project, 'A', { export: false })
  const files = await project.filesAt(await project.send())
  expect(skippedIn(files)).toEqual([['A'], ['A'], undefined])
})

it('takes in a field that others removed', async () => {
  const project = await setup('removed field', {}, FILES)
  const upstream = inBoth('glyphs/A.glif', (master) =>
    glif('A', 500 + master * 100)
  )
  heads.set('owner/repo:main', await project.commit(upstream, project.base))
  await project.pull()
  expect((await project.glyphs()).get('A')!.category).toBeNull()
})

it('puts together what both sides hid', async () => {
  const project = await setup('both', {}, FILES)
  await change(project, 'A', { export: false })
  await change(project, 'B', { export: true })
  heads.set(
    'owner/repo:main',
    await project.commit(
      inBoth('lib.plist', () => lib(['B', 'D', 'other'])),
      project.base
    )
  )
  await project.pull()
  expect(await exportsOf(project)).toEqual({
    A: false,
    B: true,
    C: true,
    D: true,
  })
  const files = await project.filesAt(await project.send())
  expect(skippedIn(files).slice(0, 2)).toEqual(
    Array(2).fill(['A', 'D', 'other'])
  )
})

it.each([
  [['a', 'b'], ['a', 'b', 'c'], ['b'], ['b', 'c']],
  [undefined, ['a'], undefined, ['a']],
  [['a'], undefined, ['a', 'b'], ['b']],
  [
    ['b', 'a'],
    ['b', 'a', 'c'],
    ['b', 'a'],
    ['b', 'a', 'c'],
  ],
])('merges the list as a set', (base, ours, theirs, expected) => {
  const [a, b, c] = [base, ours, theirs].map((names) =>
    names ? { [KEY]: names } : {}
  )
  expect(mergeUfoLib(a, b, c)).toEqual({
    value: { [KEY]: expected },
    conflicts: [],
  })
})
