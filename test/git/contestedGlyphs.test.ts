import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SyncConflictResolution } from '@/lib/github/sync/types'
import {
  deleteKumikoGlyphRecordBatch,
  loadKumikoProjectRecord,
  makeKumikoGlyphKey,
  saveKumikoGlyphRecord,
  saveKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import { asPlistDict } from '@/lib/git/derivedPlistMerge'
import { parseXmlPlist } from '@/lib/fontFormats/ufoPlist'
import { heads, resetRemote } from './fakeRemote'

const interruption = vi.hoisted(() => ({ isDue: false, isSaveDue: false }))
vi.mock('@/lib/git/remote', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/git/remote')>()),
  ...(await import('./fakeRemote')),
}))
vi.mock('@/lib/project/kumikoProjectPersistence', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@/lib/project/kumikoProjectPersistence')
    >()
  return {
    ...actual,
    saveKumikoProjectRecord: async (
      ...args: Parameters<typeof actual.saveKumikoProjectRecord>
    ) => {
      if (interruption.isSaveDue) throw new Error('interrupted')
      return actual.saveKumikoProjectRecord(...args)
    },
    updateKumikoGlyphSyncDirtyState: async (
      ...args: Parameters<typeof actual.updateKumikoGlyphSyncDirtyState>
    ) => {
      if (interruption.isDue) throw new Error('interrupted')
      return actual.updateKumikoGlyphSyncDirtyState(...args)
    },
  }
})

const {
  BASE,
  fileMap,
  fontinfo,
  glif,
  inBoth,
  lib,
  NAMES,
  setup,
  summaryOfImport,
} = await import('./multiMasterHarness')
const { buildGitSyncReport } = await import('@/lib/git/gitSync')

type Project = Awaited<ReturnType<typeof setup>>
type Files = Record<string, string | null>

const CHOICES = ['keepLocal', 'takeRemote'] as const
const WHEN = ['before a send', 'after a send'] as const
const REST = { A: 'A.glif', B: 'B.glif', C: 'C.glif' }
const listed = (files: Record<string, string>) =>
  inBoth('glyphs/contents.plist', () => fileMap(files))
const DELETED = { ...inBoth('glyphs/D.glif', () => null), ...listed(REST) }

beforeEach(() => {
  resetRemote()
  interruption.isDue = false
  interruption.isSaveDue = false
})

const reportOf = (project: Project, projectId: string) =>
  buildGitSyncReport({
    target: { projectId, repo: 'owner/repo', branch: 'main' },
    store: project.store,
  })

const pushUpstream = async (
  project: Project,
  changes: Files,
  parent = project.base
) => heads.set('owner/repo:main', await project.commit(changes, parent))

const chooseAll = async (
  project: Project,
  projectId: string,
  choice: SyncConflictResolution
) => {
  const { conflictGroups } = await reportOf(project, projectId)
  return project.pull(
    Object.fromEntries(
      conflictGroups.flatMap(({ paths }) => paths.map((path) => [path, choice]))
    )
  )
}

const expectSettled = async (project: Project, projectId: string) => {
  const sent = await project.filesAt(await project.send())
  const { glyphs } = await project.summary()
  expect((await summaryOfImport(sent)).glyphs).toEqual(glyphs)
  const report = await reportOf(project, projectId)
  expect([...report.conflicts, ...report.remoteChanges]).toEqual([])
  return { glyphs, sent }
}

// Files that Kumiko has written itself stay the same when written again.
const writeAndMerge = async (project: Project, names: string[]) => {
  for (const name of names) {
    await project.setWidth(name, 'Light', 444)
    await project.setWidth(name, 'Bold', 445)
  }
  const sha = await project.send()
  heads.set('owner/repo:main', sha)
  await project.pull({})
  return sha
}

const addGlyph = async (
  project: Project,
  projectId: string,
  name: string,
  width: number,
  model = 'D'
) => {
  await saveKumikoGlyphRecord({
    ...structuredClone((await project.glyphs()).get(model)!),
    glyphId: name,
    name,
    production: undefined,
    syncDirty: 1,
    sourceData: undefined,
  })
  const record = (await loadKumikoProjectRecord(projectId))!
  await saveKumikoProjectRecord({
    ...record,
    glyphOrder: [...record.glyphOrder, name],
    syncDirty: 1,
  })
  await project.setWidth(name, 'Light', width)
  await project.setWidth(name, 'Bold', width)
}

const renameGlyph = async (
  project: Project,
  projectId: string,
  name: string,
  newName: string
) => {
  const glyph = (await project.glyphs()).get(name)!
  await removeGlyph(projectId, name)
  await saveKumikoGlyphRecord({
    ...glyph,
    glyphId: newName,
    name: newName,
    updatedAt: glyph.updatedAt + 1,
    syncDirty: 1,
  })
  const record = (await loadKumikoProjectRecord(projectId))!
  await saveKumikoProjectRecord({
    ...record,
    glyphOrder: [...record.glyphOrder, newName],
  })
}

const removeGlyph = async (projectId: string, name: string) => {
  await deleteKumikoGlyphRecordBatch([makeKumikoGlyphKey(projectId, name)])
  const project = (await loadKumikoProjectRecord(projectId))!
  await saveKumikoProjectRecord({
    ...project,
    glyphOrder: project.glyphOrder.filter((id) => id !== name),
    syncDirty: 1,
  })
}

const setBackground = async (
  project: Project,
  name: string,
  isPresent: boolean
) => {
  const glyphs = await project.glyphs()
  const glyph = glyphs.get(name)!
  const { background } = glyphs.get('B')!.layers.Bold!
  await saveKumikoGlyphRecord({
    ...glyph,
    syncDirty: 1,
    updatedAt: glyph.updatedAt + 1,
    layers: {
      ...glyph.layers,
      Bold: {
        ...glyph.layers.Bold!,
        background: isPresent ? background : null,
      },
    },
  })
}

const BACKGROUND_ADDED = {
  'Light.ufo/bg/D.glif': glif('D', 77),
  'Light.ufo/bg/contents.plist': fileMap({
    A: 'A.glif',
    B: 'B.glif',
    D: 'D.glif',
  }),
}

describe.each([
  ['added a background in one master', BACKGROUND_ADDED],
  [
    'edited one master and added a background in the other',
    { ...BACKGROUND_ADDED, 'Bold.ufo/glyphs/D.glif': glif('D', 777) },
  ],
  [
    'edited both masters and moved the file of one',
    {
      'Bold.ufo/glyphs/D.glif': glif('D', 777),
      'Light.ufo/glyphs/D.glif': null,
      'Light.ufo/glyphs/moved.glif': glif('D', 778),
      'Light.ufo/glyphs/contents.plist': fileMap({ ...REST, D: 'moved.glif' }),
    },
  ],
] as [string, Files][])(
  'a glyph deleted here, where upstream %s',
  (what, changes) => {
    it.each(
      WHEN.flatMap((when) => CHOICES.map((item) => [when, item] as const))
    )('does as it was told, %s, %s', async (when, choice) => {
      const id = `deleted ${what} ${when} ${choice}`
      const project = await setup(id, {})
      await removeGlyph(id, 'D')
      if (when === 'after a send') await project.send()
      await pushUpstream(project, changes)

      await project.pull({})
      expect([...(await project.glyphs()).keys()]).not.toContain('D')
      const { conflictGroups } = await reportOf(project, id)
      expect(conflictGroups).toMatchObject([
        { glyphNames: ['D'], here: 'deleted', upstream: 'changed' },
      ])

      await chooseAll(project, id, choice)
      const { glyphs } = await expectSettled(project, id)
      const upstream = (await summaryOfImport({ ...BASE, ...changes })).glyphs
      expect(glyphs.D).toEqual(choice === 'keepLocal' ? undefined : upstream.D)
    })
  }
)

it.each(CHOICES)(
  'asks about a glyph of ours that upstream moved after we deleted it: %s',
  async (choice) => {
    const id = `ours moved ${choice}`
    const project = await setup(id, {})
    await addGlyph(project, id, 'n', 300)
    const sent = await project.filesAt(await project.send())
    await removeGlyph(id, 'n')
    const added = Object.fromEntries(
      ['Light.ufo', 'Bold.ufo'].flatMap((ufo) => [
        [`${ufo}/glyphs/moved.glif`, sent[`${ufo}/glyphs/n.glif`]!],
      ])
    )
    await pushUpstream(project, {
      ...added,
      ...listed({ ...REST, D: 'D.glif', n: 'moved.glif' }),
    })
    const { conflictGroups } = await reportOf(project, id)
    expect(conflictGroups).toMatchObject([
      { glyphNames: ['n'], here: 'deleted', upstream: 'changed' },
    ])
    await chooseAll(project, id, choice)
    const { glyphs } = await expectSettled(project, id)
    expect('n' in glyphs).toBe(choice === 'takeRemote')
  }
)

it('keeps a new glyph out that upstream gave the name of a merged deletion', async () => {
  const project = await setup('squashed', {})
  await removeGlyph('squashed', 'D')
  await project.send()
  await pushUpstream(project, {
    ...DELETED,
    ...inBoth('glyphs/new.glif', () => glif('D', 777)),
    ...listed({ ...REST, D: 'new.glif' }),
    ...inBoth('lib.plist', () => lib(['A', 'B', 'C'], {})),
  })
  const { conflictGroups } = await reportOf(project, 'squashed')
  await chooseAll(project, 'squashed', 'keepLocal')
  const { glyphs } = await expectSettled(project, 'squashed')
  expect('D' in glyphs).toBe(conflictGroups.length === 0)
})

describe.each([
  ['deleted it', DELETED, ['A', 'B', 'C']],
  [
    'renamed it',
    {
      ...inBoth('glyphs/D.glif', () => glif('D2', 777)),
      ...listed({ ...REST, D2: 'D.glif' }),
    },
    ['A', 'B', 'C', 'D2'],
  ],
] as [string, Files, string[]][])(
  'a glyph kept although upstream %s',
  (what, changes, names) => {
    it.each(WHEN)(
      'keeps its production name and its place, %s',
      async (when) => {
        const id = `kept ${what} ${when}`
        const project = await setup(id, {})
        await project.setWidth('D', 'Light', 331)
        if (when === 'after a send') await project.send()
        await pushUpstream(project, {
          ...changes,
          ...inBoth('lib.plist', () => lib(names, {})),
        })
        await chooseAll(project, id, 'keepLocal')
        const { glyphs, sent } = await expectSettled(project, id)
        expect(Object.keys(glyphs)).toEqual(['A', 'B', 'C', 'D'])
        for (const master of ['Light', 'Bold']) {
          const merged = asPlistDict(
            parseXmlPlist(sent[`${master}.ufo/lib.plist`]!)
          )
          expect(merged['public.postscriptNames']).toEqual({ D: 'D.prod' })
          expect(merged['public.glyphOrder']).toEqual(['A', 'B', 'C', 'D'])
        }
      }
    )
  }
)

describe.each([
  ['D', true, false],
  ['D', true, true],
  ['A', false, false],
  ['A', false, true],
])(
  'a glyph %s with nothing new but its background: %s, written here before: %s',
  (name, isPresent, isWritten) => {
    it.each(CHOICES)(
      'is asked about once upstream deleted it: %s',
      async (choice) => {
        const id = `background ${name} ${choice} ${isWritten}`
        const project = await setup(id, {})
        const base = isWritten
          ? await writeAndMerge(project, [name])
          : project.base
        await setBackground(project, name, isPresent)
        const files = Object.fromEntries(
          ['A', 'B', 'C', 'D'].flatMap((item) =>
            item === name ? [] : [[item, `${item}.glif`]]
          )
        )
        await pushUpstream(
          project,
          {
            ...inBoth(`glyphs/${name}.glif`, () => null),
            ...listed(files),
            ...(name === 'A'
              ? {
                  ...inBoth('bg/A.glif', () => null),
                  ...inBoth('bg/contents.plist', () =>
                    fileMap({ B: 'B.glif' })
                  ),
                }
              : {}),
          },
          base
        )
        const { conflictGroups } = await reportOf(project, id)
        expect(conflictGroups).toMatchObject([
          { glyphNames: [name], here: 'changed', upstream: 'deleted' },
        ])
        await chooseAll(project, id, choice)
        const { glyphs } = await expectSettled(project, id)
        expect(name in glyphs).toBe(choice === 'keepLocal')
        if (choice === 'keepLocal') {
          expect(Boolean(glyphs[name]!.layers.Bold!.background)).toBe(isPresent)
        }
      }
    )
  }
)

describe('a file that upstream gave to a new glyph', () => {
  const MOVED = {
    ...inBoth('glyphs/D.glif', (master) => glif('N', 800 + master)),
    ...inBoth('glyphs/moved.glif', (master) => glif('D', 500 + master * 100)),
    ...listed({ ...REST, D: 'moved.glif', N: 'D.glif' }),
    ...inBoth('lib.plist', () =>
      lib(['A', 'N', 'B', 'C', 'D'], { D: 'D.theirs', N: 'N.prod' })
    ),
  }
  it.each([
    ['keepLocal', 331, 'before a send'],
    ['keepLocal', 331, 'after a send'],
    ['takeRemote', 500, 'before a send'],
    ['takeRemote', 500, 'after a send'],
  ] as const)(
    'leaves room for both: %s, %s, %s',
    async (choice, width, when) => {
      const id = `room ${choice} ${when}`
      const project = await setup(id, {})
      await project.setWidth('D', 'Light', 331)
      if (when === 'after a send') await project.send()
      await pushUpstream(project, MOVED)
      const { conflictGroups } = await reportOf(project, id)
      expect(conflictGroups).toMatchObject([
        { glyphNames: ['D', 'N'], here: 'changed', upstream: 'changed' },
      ])
      await chooseAll(project, id, choice)
      const { glyphs } = await expectSettled(project, id)
      expect(Object.keys(glyphs).sort()).toEqual(['A', 'B', 'C', 'D', 'N'])
      expect(glyphs.D!.layers.Light!.metrics.width).toBe(width)
      expect(glyphs.N!.layers.Light!.metrics.width).toBe(800)
      // Only upstream changed the names, so they come along either way.
      expect(glyphs.D!.production).toBe('D.theirs')
      expect(glyphs.N!.production).toBe('N.prod')
      expect((await project.summary()).order).toEqual(['A', 'N', 'B', 'C', 'D'])
    }
  )

  it('does not list the new glyph before that is decided', async () => {
    const project = await setup('undecided', {})
    await project.setWidth('D', 'Light', 331)
    await project.setWidth('C', 'Light', 332)
    await pushUpstream(project, {
      ...MOVED,
      ...inBoth('glyphs/C.glif', () => null),
      ...listed({ A: 'A.glif', B: 'B.glif', D: 'moved.glif', N: 'D.glif' }),
    })
    const { conflictGroups } = await reportOf(project, 'undecided')
    const [first] = conflictGroups
    expect(first!.glyphNames).toEqual(['C'])
    await project.pull(
      Object.fromEntries(first!.paths.map((path) => [path, 'keepLocal']))
    )
    const [names] = (await project.summary()).contents![0]!
    expect(names).not.toHaveProperty('N')
  })

  it('keeps the background with its glyph', async () => {
    const project = await setup('room below', {})
    await setBackground(project, 'A', false)
    await project.setWidth('A', 'Light', 331)
    const files = { B: 'B.glif', A: 'moved.glif', N: 'A.glif' }
    await pushUpstream(project, {
      ...inBoth('glyphs/A.glif', () => glif('N', 800)),
      ...inBoth('glyphs/moved.glif', (master) => glif('A', 500 + master * 100)),
      ...listed({ ...files, C: 'C.glif', D: 'D.glif' }),
      ...inBoth('bg/A.glif', () => glif('N', 80)),
      ...inBoth('bg/moved.glif', () => glif('A', 50)),
      ...inBoth('bg/contents.plist', () => fileMap(files)),
    })
    await chooseAll(project, 'room below', 'keepLocal')
    const { glyphs } = await expectSettled(project, 'room below')
    expect(glyphs.A!.layers.Light!.background?.metrics.width).toBe(50)
    expect(glyphs.A!.layers.Bold!.background).toBeFalsy()
    expect(glyphs.N!.layers.Bold!.background?.metrics.width).toBe(80)
  })

  it.each(['edited', 'deleted'])(
    'keeps the new glyph out where one master has no room for both: %s',
    async (what) => {
      const id = `no room ${what}`
      const project = await setup(id, {})
      if (what === 'deleted') await removeGlyph(id, 'D')
      else await project.setWidth('D', 'Light', 331)
      await pushUpstream(project, {
        'Bold.ufo/glyphs/D.glif': glif('N', 801),
        'Bold.ufo/glyphs/contents.plist': fileMap({ ...REST, N: 'D.glif' }),
        'Light.ufo/glyphs/D.glif': null,
        'Light.ufo/glyphs/moved.glif': glif('N', 800),
        'Light.ufo/glyphs/contents.plist': fileMap({
          ...REST,
          N: 'moved.glif',
        }),
      })
      await chooseAll(project, id, 'keepLocal')
      const { glyphs } = await expectSettled(project, id)
      expect(Object.keys(glyphs).sort()).toEqual(
        what === 'deleted' ? ['A', 'B', 'C'] : ['A', 'B', 'C', 'D']
      )
      expect(glyphs.D?.layers.Light?.metrics.width).toBe(
        what === 'deleted' ? undefined : 331
      )
    }
  )

  it('keeps the new glyph out of a master that has room as well', async () => {
    const project = await setup('half room', {})
    await project.setWidth('D', 'Light', 331)
    await pushUpstream(project, {
      ...inBoth('glyphs/D.glif', () => glif('N', 800)),
      'Bold.ufo/glyphs/contents.plist': fileMap({ ...REST, N: 'D.glif' }),
      'Light.ufo/glyphs/moved.glif': glif('D', 700),
      'Light.ufo/glyphs/contents.plist': fileMap({
        ...REST,
        D: 'moved.glif',
        N: 'D.glif',
      }),
    })
    await chooseAll(project, 'half room', 'keepLocal')
    const { glyphs } = await expectSettled(project, 'half room')
    expect(Object.keys(glyphs).sort()).toEqual(['A', 'B', 'C', 'D'])
    expect(glyphs.D!.layers.Light!.metrics.width).toBe(331)
  })

  it('keeps a row of glyphs whose files upstream passed on', async () => {
    const project = await setup('row', {})
    for (const [name, width] of [
      ['A', 301],
      ['B', 302],
      ['C', 303],
      ['D', 304],
    ] as const) {
      await project.setWidth(name, 'Light', width)
    }
    await pushUpstream(project, {
      ...inBoth('glyphs/A.glif', () => null),
      ...inBoth('glyphs/B.glif', () => glif('A', 700)),
      ...inBoth('glyphs/C.glif', () => glif('B', 700)),
      ...inBoth('glyphs/D.glif', () => glif('C', 700)),
      ...listed({ A: 'B.glif', B: 'C.glif', C: 'D.glif' }),
    })
    await chooseAll(project, 'row', 'keepLocal')
    const { glyphs } = await expectSettled(project, 'row')
    expect(
      ['A', 'B', 'C', 'D'].map(
        (name) => glyphs[name]!.layers.Light!.metrics.width
      )
    ).toEqual([301, 302, 303, 304])
  })

  it.each(CHOICES)('settles a chain of them: %s', async (choice) => {
    const id = `chain ${choice}`
    const project = await setup(id, {})
    await project.setWidth('C', 'Light', 331)
    await pushUpstream(project, {
      ...inBoth('glyphs/D.glif', (master) => glif('C', 700 + master)),
      ...inBoth('glyphs/C.glif', () => glif('N', 800)),
      ...inBoth('glyphs/new.glif', () => glif('X', 900)),
      ...listed({
        A: 'A.glif',
        B: 'B.glif',
        C: 'D.glif',
        N: 'C.glif',
        X: 'new.glif',
      }),
    })
    await chooseAll(project, id, choice)
    const { glyphs } = await expectSettled(project, id)
    expect(Object.keys(glyphs).sort()).toEqual(
      choice === 'keepLocal'
        ? ['A', 'B', 'C', 'D', 'X']
        : ['A', 'B', 'C', 'N', 'X']
    )
    expect(glyphs.C!.layers.Light!.metrics.width).toBe(
      choice === 'keepLocal' ? 331 : 700
    )
  })
})

it('takes glyphs that were swapped back along with a rename', async () => {
  const id = 'swapped back'
  const project = await setup(id, {})
  const swapped = {
    ...inBoth('glyphs/C.glif', () => glif('D', 700)),
    ...inBoth('glyphs/D.glif', () => glif('C', 800)),
    ...listed({ ...REST, C: 'D.glif', D: 'C.glif' }),
  }
  await project.setWidth('C', 'Light', 331)
  await project.send()
  await pushUpstream(project, swapped)
  await chooseAll(project, id, 'keepLocal')
  await project.send()
  await setBackground(project, 'C', true)
  await pushUpstream(
    project,
    {
      ...inBoth('glyphs/D.glif', () => glif('N', 801)),
      ...listed({ A: 'A.glif', B: 'B.glif', D: 'C.glif', N: 'D.glif' }),
    },
    heads.get('owner/repo:main')!
  )
  await chooseAll(project, id, 'takeRemote')
  const { glyphs } = await expectSettled(project, id)
  expect(Object.keys(glyphs).sort()).toEqual(['A', 'B', 'D', 'N'])
})

describe('a pull that was interrupted', () => {
  it('sends what it saved before, if that is kept', async () => {
    const id = 'half saved'
    const project = await setup(id, {})
    await project.setWidth('C', 'Light', 331)
    const sent = await project.filesAt(await project.send())
    await renameGlyph(project, id, 'C', 'X')
    const renamed = Object.fromEntries(
      ['Light.ufo', 'Bold.ufo'].flatMap((ufo) =>
        ['glyphs/A.glif', 'bg/A.glif'].map((file) => [
          `${ufo}/${file}`,
          sent[`${ufo}/${file}`]!.replace('name="A"', 'name="A2"'),
        ])
      )
    )
    await pushUpstream(project, {
      ...sent,
      ...renamed,
      ...listed({ A2: 'A.glif', B: 'B.glif', C: 'C.glif', D: 'D.glif' }),
      ...inBoth('bg/contents.plist', () =>
        fileMap({ A2: 'A.glif', B: 'B.glif' })
      ),
    })
    interruption.isSaveDue = true
    await expect(project.pull({})).rejects.toThrow()
    interruption.isSaveDue = false
    const { conflictGroups } = await reportOf(project, id)
    expect(conflictGroups).toHaveLength(1)
    await chooseAll(project, id, 'keepLocal')
    await expectSettled(project, id)
  })

  it.each(CHOICES)(
    'leaves a returning glyph the same on both sides: %s',
    async (choice) => {
      const id = `interrupted ${choice}`
      const project = await setup(id, {})
      await removeGlyph(id, 'D')
      await pushUpstream(project, {
        'Light.ufo/glyphs/D.glif': glif('D', 777),
      })
      interruption.isDue = true
      await expect(chooseAll(project, id, 'takeRemote')).rejects.toThrow()
      interruption.isDue = false
      await chooseAll(project, id, choice)
      const { glyphs } = await expectSettled(project, id)
      expect(glyphs.D?.layers.Light?.metrics.width).toBe(777)
    }
  )

  it.each([
    ['deleted', 'before a send', DELETED, undefined],
    ['deleted', 'after a send', DELETED, undefined],
    [
      'edited',
      'after a send',
      { 'Light.ufo/glyphs/D.glif': glif('D', 777) },
      777,
    ],
  ] as [string, string, Files, number | undefined][])(
    'leaves a glyph that upstream %s the same on both sides, %s',
    async (what, when, changes, width) => {
      const id = `interrupted ${what} ${when}`
      const project = await setup(id, {})
      await project.setWidth('D', 'Light', 331)
      if (when === 'after a send') await project.send()
      await pushUpstream(project, changes)
      interruption.isDue = true
      await expect(chooseAll(project, id, 'takeRemote')).rejects.toThrow()
      interruption.isDue = false
      await chooseAll(project, id, 'keepLocal')
      const { glyphs } = await expectSettled(project, id)
      expect(glyphs.D?.layers.Light?.metrics.width).toBe(width)
    }
  )
})

it('sends and asks about project files only where there is a reason to', async () => {
  const id = 'project files'
  const project = await setup(id, {})
  await project.setWidth('C', 'Light', 331)
  const record = (await loadKumikoProjectRecord(id))!
  await saveKumikoProjectRecord({
    ...record,
    lineMetricsHorizontalLayout: { ascender: { value: 700 } },
    syncDirty: 1,
  } as typeof record)
  const upstream = {
    ...inBoth('fontinfo.plist', (master) =>
      fontinfo(650, ['Light', 'Bold'][master]!)
    ),
    'Light.ufo/glyphs/C.glif': glif('C', 777),
  }
  await pushUpstream(project, upstream)
  const paths = ['Light.ufo/fontinfo.plist', 'Bold.ufo/fontinfo.plist']
  await project.pull(
    Object.fromEntries(paths.map((path) => [path, 'takeRemote' as const]))
  )
  const { conflictGroups } = await reportOf(project, id)
  expect(conflictGroups.map(({ key }) => key)).toEqual(['glyph:C'])

  await chooseAll(project, id, 'takeRemote')
  const { localChanges } = await reportOf(project, id)
  expect(localChanges.map(({ path }) => path)).toEqual([])
})

describe('production names that both sides changed', () => {
  const setProduction = async (project: Project, id: string) => {
    const glyph = (await project.glyphs()).get('D')!
    await saveKumikoGlyphRecord({
      ...glyph,
      production: 'D.mine',
      syncDirty: 1,
      updatedAt: glyph.updatedAt + 1,
    })
    const record = (await loadKumikoProjectRecord(id))!
    await saveKumikoProjectRecord({ ...record, syncDirty: 1 })
  }
  const NAMED = inBoth('lib.plist', () =>
    lib(['A', 'B', 'C', 'D'], { D: 'D.theirs' })
  )

  it.each([
    ['keepLocal', 'D.mine'],
    ['takeRemote', 'D.theirs'],
  ] as const)('go with their glyph: %s', async (choice, production) => {
    const id = `names ${choice}`
    const project = await setup(id, {})
    await project.setWidth('D', 'Light', 331)
    await setProduction(project, id)
    await pushUpstream(project, {
      ...NAMED,
      'Light.ufo/glyphs/D.glif': glif('D', 777),
    })
    const { conflictGroups } = await reportOf(project, id)
    expect(conflictGroups.map(({ key }) => key)).toEqual(['glyph:D'])
    await chooseAll(project, id, choice)
    const { glyphs } = await expectSettled(project, id)
    expect(glyphs.D!.production).toBe(production)
  })

  it('are one item for all masters where the drawings agree', async () => {
    const project = await setup('names only', {})
    await setProduction(project, 'names only')
    await pushUpstream(project, NAMED)
    const { conflictGroups } = await reportOf(project, 'names only')
    expect(conflictGroups).toMatchObject([
      {
        paths: expect.arrayContaining([
          'Bold.ufo/lib.plist',
          'Light.ufo/lib.plist',
        ]),
      },
    ])
    await chooseAll(project, 'names only', 'takeRemote')
    const { glyphs } = await expectSettled(project, 'names only')
    expect(glyphs.D!.production).toBe('D.theirs')
  })
})

describe('what was taken while another conflict stayed open', () => {
  it.each([
    [
      'glyphs that swapped files',
      {
        ...inBoth('glyphs/C.glif', () => glif('D', 700)),
        ...inBoth('glyphs/D.glif', () => glif('C', 800)),
        ...listed({ A: 'A.glif', B: 'B.glif', C: 'D.glif', D: 'C.glif' }),
      },
    ],
    [
      'a glyph with a new background',
      {
        ...inBoth('glyphs/D.glif', () => glif('D', 700)),
        ...inBoth('bg/D.glif', () =>
          glif('D', 70).replace('<outline>', '<unicode hex="0044"/><outline>')
        ),
        ...inBoth('bg/contents.plist', () =>
          fileMap({ A: 'A.glif', B: 'B.glif', D: 'D.glif' })
        ),
      },
    ],
  ] as [string, Files][])(
    'is not asked about again: %s',
    async (what, changes) => {
      const project = await setup(what, {})
      await project.setWidth('A', 'Light', 331)
      await project.setWidth('D', 'Light', 332)
      if (what.includes('background')) await setBackground(project, 'D', true)
      await pushUpstream(project, {
        ...changes,
        'Light.ufo/glyphs/A.glif': glif('A', 777),
      })
      const first = await reportOf(project, what)
      const paths = first.conflictGroups.flatMap((item) =>
        item.glyphNames.includes('A') ? [] : item.paths
      )
      await project.pull(
        Object.fromEntries(paths.map((path) => [path, 'takeRemote' as const]))
      )
      const { conflictGroups } = await reportOf(project, what)
      expect(conflictGroups.map(({ key }) => key)).toEqual(['glyph:A'])
      await chooseAll(project, what, 'keepLocal')
      await expectSettled(project, what)
    }
  )
})

it('keeps their background out of a new glyph that is ours', async () => {
  const project = await setup('both new', {})
  await addGlyph(project, 'both new', 'N', 300)
  await pushUpstream(project, {
    ...inBoth('glyphs/new.glif', () => glif('N', 900)),
    ...listed({ ...REST, D: 'D.glif', N: 'new.glif' }),
    'Light.ufo/bg/new.glif': glif('N', 90),
    'Light.ufo/bg/contents.plist': fileMap({
      A: 'A.glif',
      B: 'B.glif',
      N: 'new.glif',
    }),
  })
  await chooseAll(project, 'both new', 'keepLocal')
  const { glyphs } = await expectSettled(project, 'both new')
  expect(glyphs.N!.layers.Light!.background).toBeFalsy()
})

it('takes the background too where a new glyph has the old name here', async () => {
  const id = 'old name again'
  const project = await setup(id, {})
  const glyph = (await project.glyphs()).get('A')!
  await removeGlyph(id, 'A')
  const save = async (name: string, changes: object) => {
    await saveKumikoGlyphRecord({
      ...structuredClone(glyph),
      glyphId: name,
      name,
      syncDirty: 1,
      ...changes,
    })
    const record = (await loadKumikoProjectRecord(id))!
    await saveKumikoProjectRecord({
      ...record,
      glyphOrder: [...record.glyphOrder, name],
      syncDirty: 1,
    })
  }
  await save('L', {})
  await project.send()
  await save('A', { sourceData: undefined })
  await setBackground(project, 'A', false)
  await project.setWidth('A', 'Light', 331)
  const upstream = { 'Light.ufo/glyphs/A.glif': glif('A', 777) }
  await pushUpstream(project, upstream)
  const { conflictGroups } = await reportOf(project, id)
  expect(conflictGroups.map(({ glyphNames }) => glyphNames)).toEqual([
    expect.arrayContaining(['A']),
  ])
  await chooseAll(project, id, 'takeRemote')
  const { glyphs } = await expectSettled(project, id)
  const theirs = (await summaryOfImport({ ...BASE, ...upstream })).glyphs
  expect(glyphs.A).toEqual(theirs.A)
})

describe('a file that upstream only moved', () => {
  it('is no question about a glyph that nobody edited', async () => {
    const project = await setup('moved', {})
    await project.setWidth('D', 'Light', 331)
    await pushUpstream(project, {
      ...inBoth('glyphs/C.glif', () => null),
      ...inBoth('glyphs/moved.glif', () => glif('C', 777)),
      ...listed({ A: 'A.glif', B: 'B.glif', C: 'moved.glif', D: 'D.glif' }),
    })
    expect((await reportOf(project, 'moved')).conflictGroups).toEqual([])
    await project.pull({})
    const { glyphs } = await expectSettled(project, 'moved')
    expect(glyphs.C!.layers.Light!.metrics.width).toBe(777)
  })

  it('is no question about a new glyph that both sides have the same', async () => {
    const project = await setup('same new', {})
    await addGlyph(project, 'same new', 'N', 300)
    const sent = await project.filesAt(await project.send())
    await project.setWidth('D', 'Light', 331)
    await pushUpstream(project, {
      'Light.ufo/glyphs/new.glif': sent['Light.ufo/glyphs/N_.glif']!,
      'Bold.ufo/glyphs/new.glif': sent['Bold.ufo/glyphs/N_.glif']!,
      ...listed({ ...REST, D: 'D.glif', N: 'new.glif' }),
    })
    expect((await reportOf(project, 'same new')).conflictGroups).toEqual([])
    await project.pull({})
    const { glyphs } = await expectSettled(project, 'same new')
    expect(glyphs.N!.layers.Light!.metrics.width).toBe(300)
  })

  it.each(CHOICES)(
    'is a question when another glyph has the name here: %s',
    async (choice) => {
      const id = `name taken ${choice}`
      const project = await setup(id, {})
      await removeGlyph(id, 'C')
      await project.send()
      await addGlyph(project, id, 'C', 300)
      await pushUpstream(project, {
        'Light.ufo/glyphs/C.glif': null,
        'Light.ufo/glyphs/moved.glif': BASE['Light.ufo/glyphs/C.glif']!,
        'Light.ufo/glyphs/contents.plist': fileMap({
          A: 'A.glif',
          B: 'B.glif',
          C: 'moved.glif',
          D: 'D.glif',
        }),
      })
      const { conflictGroups } = await reportOf(project, id)
      expect(conflictGroups.map(({ key }) => key)).toEqual(['glyph:C'])
      await chooseAll(project, id, choice)
      const { glyphs } = await expectSettled(project, id)
      const theirs = (await summaryOfImport(BASE)).glyphs.C!
      const widthOf = (master: string) =>
        glyphs.C!.layers[master]!.metrics.width
      expect([widthOf('Light'), widthOf('Bold')]).toEqual(
        choice === 'keepLocal'
          ? [300, 300]
          : [
              theirs.layers.Light!.metrics.width,
              theirs.layers.Bold!.metrics.width,
            ]
      )
    }
  )
})

it('keeps ours where upstream passed the files of two glyphs on', async () => {
  const project = await setup('passed on', {})
  await project.setWidth('C', 'Light', 331)
  await project.setWidth('D', 'Light', 332)
  await pushUpstream(project, {
    ...inBoth('glyphs/C.glif', () => null),
    ...inBoth('glyphs/D.glif', () => glif('C', 700)),
    ...inBoth('glyphs/new.glif', () => glif('D', 800)),
    ...listed({ A: 'A.glif', B: 'B.glif', C: 'D.glif', D: 'new.glif' }),
  })
  await chooseAll(project, 'passed on', 'keepLocal')
  const { glyphs } = await expectSettled(project, 'passed on')
  expect(glyphs.C!.layers.Light!.metrics.width).toBe(331)
  expect(glyphs.D!.layers.Light!.metrics.width).toBe(332)
})

it('does not ask again about a moved glyph that was taken', async () => {
  const project = await setup('moved and taken', {})
  await removeGlyph('moved and taken', 'C')
  await project.setWidth('D', 'Light', 331)
  await pushUpstream(project, {
    'Light.ufo/glyphs/C.glif': null,
    'Light.ufo/glyphs/moved.glif': BASE['Light.ufo/glyphs/C.glif']!,
    'Light.ufo/glyphs/contents.plist': fileMap({
      A: 'A.glif',
      B: 'B.glif',
      C: 'moved.glif',
      D: 'D.glif',
    }),
    'Light.ufo/glyphs/D.glif': glif('D', 777),
  })
  const first = await reportOf(project, 'moved and taken')
  expect(first.conflictGroups.map(({ key }) => key)).toEqual([
    'glyph:C',
    'glyph:D',
  ])
  await project.pull(
    Object.fromEntries(
      first.conflictGroups[0]!.paths.map((path) => [path, 'takeRemote'])
    )
  )
  const { conflictGroups } = await reportOf(project, 'moved and taken')
  expect(conflictGroups.map(({ key }) => key)).toEqual(['glyph:D'])
  await chooseAll(project, 'moved and taken', 'keepLocal')
  const { glyphs } = await expectSettled(project, 'moved and taken')
  expect(glyphs.C!.layers.Light).toBeDefined()
})

it.each(CHOICES)(
  'decides glyphs together whose files differ since an earlier answer: %s',
  async (choice) => {
    const id = `earlier answer ${choice}`
    const project = await setup(id, {})
    await project.setWidth('C', 'Light', 331)
    await project.setWidth('D', 'Light', 332)
    const base = await project.commit(
      {
        ...inBoth('glyphs/C.glif', () => glif('X', 700)),
        ...inBoth('glyphs/D.glif', () => glif('C', 800)),
        ...listed({ A: 'A.glif', B: 'B.glif', X: 'C.glif', C: 'D.glif' }),
      },
      project.base
    )
    heads.set('owner/repo:main', base)
    await chooseAll(project, id, 'keepLocal')
    await project.send()
    await project.setWidth('C', 'Bold', 333)
    await pushUpstream(
      project,
      inBoth('glyphs/D.glif', () => glif('C', 900)),
      base
    )
    const { conflictGroups } = await reportOf(project, id)
    expect(conflictGroups).toHaveLength(1)
    expect(conflictGroups[0]!.glyphNames).toEqual(
      expect.arrayContaining(['C', 'D'])
    )
    await chooseAll(project, id, choice)
    const { glyphs } = await expectSettled(project, id)
    expect(glyphs.C!.layers.Bold!.metrics.width).toBe(
      choice === 'keepLocal' ? 333 : 900
    )
    // Kept by the earlier answer, and nothing about it is new.
    expect(glyphs.D!.layers.Light!.metrics.width).toBe(332)
    expect(glyphs.D!.layers.Bold).toBeDefined()
  }
)

it.each(CHOICES)(
  'asks when the name of a glyph renamed here is used again and upstream moves the old one: %s',
  async (choice) => {
    const id = `name used again ${choice}`
    const project = await setup(id, {})
    await renameGlyph(project, id, 'C', 'L')
    await project.send()
    await addGlyph(project, id, 'C', 300)
    await project.setWidth('L', 'Bold', 331)
    await pushUpstream(project, {
      ...inBoth('glyphs/C.glif', () => null),
      ...inBoth('glyphs/moved.glif', () => glif('C', 700)),
      ...listed({ A: 'A.glif', B: 'B.glif', C: 'moved.glif', D: 'D.glif' }),
    })
    const { conflictGroups } = await reportOf(project, id)
    expect(conflictGroups.flatMap(({ glyphNames }) => glyphNames)).toEqual(
      expect.arrayContaining(['C', 'L'])
    )
    await chooseAll(project, id, choice)
    const { glyphs } = await expectSettled(project, id)
    expect(glyphs.C!.layers.Light!.metrics.width).toBe(
      choice === 'keepLocal' ? 300 : 700
    )
  }
)

it.each(
  CHOICES.flatMap((choice) => [
    ['swapped', choice, { A: 'B', B: 'A' }] as const,
    ['shifted', choice, { A: 'B', B: 'E' }] as const,
  ])
)(
  'keeps production names with their glyphs when upstream %s the names: %s',
  async (_, choice, names: Record<string, string>) => {
    const id = `production ${Object.values(names).join('')} ${choice}`
    const project = await setup(
      id,
      {},
      {
        ...BASE,
        ...inBoth('lib.plist', () => lib(NAMES, { A: 'A.prod', D: 'D.prod' })),
      }
    )
    await project.setWidth('A', 'Light', 331)
    const renamed = NAMES.map((name) => names[name] ?? name)
    await pushUpstream(project, {
      ...inBoth('glyphs/A.glif', () => glif(names.A!, 500)),
      ...inBoth('glyphs/B.glif', () => glif(names.B!, 700)),
      ...inBoth('bg/A.glif', () => null),
      ...inBoth('bg/B.glif', () => null),
      ...inBoth('bg/contents.plist', () => fileMap({})),
      ...inBoth('glyphs/contents.plist', () =>
        fileMap(
          Object.fromEntries(
            NAMES.map((name) => [names[name] ?? name, `${name}.glif`])
          )
        )
      ),
      ...inBoth('lib.plist', () =>
        lib(renamed, { [names.A!]: 'A.prod', D: 'D.prod' })
      ),
    })
    await chooseAll(project, id, choice)
    const { glyphs } = await expectSettled(project, id)
    expect(
      Object.keys(glyphs).filter((name) => glyphs[name]!.production)
    ).toEqual(choice === 'keepLocal' ? ['A', 'D'] : [names.A, 'D'])
  }
)

it.each(CHOICES)(
  'gives a new glyph no production name of the other new one: %s',
  async (choice) => {
    const id = `production of new ${choice}`
    const project = await setup(id, {})
    await addGlyph(project, id, 'E', 300)
    await pushUpstream(project, {
      ...inBoth('glyphs/E.glif', () => glif('E', 700)),
      ...listed({ ...REST, D: 'D.glif', E: 'E.glif' }),
      ...inBoth('lib.plist', () => lib([...NAMES, 'E'], { E: 'E.prod' })),
    })
    await chooseAll(project, id, choice)
    const { glyphs } = await expectSettled(project, id)
    expect(glyphs.E!.production ?? undefined).toBe(
      choice === 'keepLocal' ? undefined : 'E.prod'
    )
  }
)

it.each([500, 700])(
  'asks about a name deleted on both sides only if its new glyph changed: %s',
  async (width) => {
    const id = `deleted twice ${width}`
    const project = await setup(id, {})
    await removeGlyph(id, 'D')
    await pushUpstream(project, {
      ...inBoth('glyphs/D.glif', () => null),
      ...inBoth('glyphs/C.glif', (master) => glif('D', width + master * 100)),
      ...listed({ A: 'A.glif', B: 'B.glif', D: 'C.glif' }),
    })
    const { conflictGroups } = await reportOf(project, id)
    expect(conflictGroups).toHaveLength(width === 500 ? 0 : 1)
    await chooseAll(project, id, 'takeRemote')
    const { glyphs } = await expectSettled(project, id)
    expect(Object.keys(glyphs).sort()).toEqual(['A', 'B', 'D'])
  }
)

it.each(CHOICES)(
  'asks before a sent deletion and a new glyph meet a moved file: %s',
  async (choice) => {
    const id = `made again ${choice}`
    const project = await setup(id, {})
    await removeGlyph(id, 'D')
    await project.send()
    await addGlyph(project, id, 'D', 300, 'C')
    await pushUpstream(project, {
      ...inBoth('glyphs/D.glif', () => null),
      ...inBoth('glyphs/moved.glif', () => glif('D', 777)),
      ...listed({ ...REST, D: 'moved.glif' }),
    })
    expect((await reportOf(project, id)).conflictGroups).toHaveLength(1)
    await chooseAll(project, id, choice)
    const { glyphs } = await expectSettled(project, id)
    expect([
      glyphs.D?.layers.Light?.metrics.width,
      glyphs.D?.production,
    ]).toEqual(choice === 'keepLocal' ? [300, null] : [777, 'D.prod'])
  }
)

it('merges a background removed here with an outline edited upstream', async () => {
  const project = await setup('background gone', {})
  await setBackground(project, 'A', false)
  await pushUpstream(project, {
    'Light.ufo/glyphs/A.glif': glif('A', 777),
    'Bold.ufo/glyphs/A.glif': glif('A', 778),
  })
  expect((await reportOf(project, 'background gone')).conflictGroups).toEqual(
    []
  )
  await project.pull({})
  const { glyphs } = await expectSettled(project, 'background gone')
  expect(glyphs.A!.layers.Light!.metrics.width).toBe(777)
  expect(glyphs.A!.layers.Bold!.background).toBeFalsy()
})

it.each(WHEN)(
  'takes the outline of a glyph that upstream only renamed, %s',
  async (when) => {
    const project = await setup(when, {})
    const width = (await project.summary()).glyphs.D!.layers.Light!.metrics
      .width
    await project.setWidth('D', 'Light', 331)
    if (when === 'after a send') await project.send()
    await pushUpstream(project, {
      ...Object.fromEntries(
        ['Light.ufo/glyphs/D.glif', 'Bold.ufo/glyphs/D.glif'].map((path) => [
          path,
          BASE[path]!.replace('name="D"', 'name="D2"'),
        ])
      ),
      ...listed({ ...REST, D2: 'D.glif' }),
    })
    await chooseAll(project, when, 'takeRemote')
    const { glyphs } = await expectSettled(project, when)
    expect(glyphs.D2!.layers.Light!.metrics.width).toBe(width)
  }
)

it('asks about a glyph that was deleted before another one got its name', async () => {
  const project = await setup('renamed over', {})
  await removeGlyph('renamed over', 'C')
  await project.send()
  await renameGlyph(project, 'renamed over', 'D', 'C')
  await pushUpstream(project, {
    'Light.ufo/bg/C.glif': glif('C', 77),
    'Light.ufo/bg/contents.plist': fileMap({
      A: 'A.glif',
      B: 'B.glif',
      C: 'C.glif',
    }),
  })
  const { conflictGroups } = await reportOf(project, 'renamed over')
  expect(conflictGroups.flatMap(({ glyphNames }) => glyphNames)).toContain('C')
  await chooseAll(project, 'renamed over', 'keepLocal')
  const { glyphs } = await expectSettled(project, 'renamed over')
  expect(glyphs.C!.layers.Light!.background).toBeFalsy()
})

it.each([
  ['edits', {}],
  ['edits and adds a background to', BACKGROUND_ADDED],
] as [string, Files][])(
  'is one row when upstream %s a glyph renamed here',
  async (id, changes) => {
    const project = await setup(id, {})
    await renameGlyph(project, id, 'D', 'L')
    await pushUpstream(project, {
      ...changes,
      ...inBoth('glyphs/D.glif', () => glif('D', 777)),
    })
    const { conflictGroups } = await reportOf(project, id)
    expect(conflictGroups).toMatchObject([
      { here: 'renamed', formerName: 'D', upstream: 'changed' },
    ])
    expect(conflictGroups[0]!.upstreamName).toBeUndefined()
    await chooseAll(project, id, 'keepLocal')
    const { glyphs } = await expectSettled(project, id)
    expect(Object.keys(glyphs).sort()).toEqual(['A', 'B', 'C', 'L'])
  }
)

it('decides a new background along with its renamed glyph', async () => {
  const project = await setup('renamed with background', {})
  await setBackground(project, 'D', true)
  await renameGlyph(project, 'renamed with background', 'D', 'L')
  await pushUpstream(project, DELETED)
  const { conflictGroups } = await reportOf(project, 'renamed with background')
  expect(conflictGroups).toHaveLength(1)
  expect(conflictGroups[0]!.paths.join()).toContain('Bold.ufo/bg/')
  await chooseAll(project, 'renamed with background', 'takeRemote')
  const { sent } = await expectSettled(project, 'renamed with background')
  const sample = Object.keys(sent).filter((path) => /\/bg\/[^AB]/.test(path))
  expect(sample.filter((path) => path.endsWith('.glif'))).toEqual([])
})

describe('hints', () => {
  it('names the new glyph that looks like the deleted one', async () => {
    const project = await setup('hint', {})
    await project.setWidth('D', 'Light', 331)
    await pushUpstream(project, {
      ...DELETED,
      ...inBoth('glyphs/new.glif', (master) => glif('D2', 500 + master * 100)),
      ...inBoth('glyphs/other.glif', () => glif('N', 900)),
      ...listed({ ...REST, D2: 'new.glif', N: 'other.glif' }),
    })
    const { conflictGroups } = await reportOf(project, 'hint')
    expect(conflictGroups).toMatchObject([
      { glyphNames: ['D'], upstream: 'deleted', mayBeCalled: 'D2' },
    ])
  })

  it('tells which choice leaves masters that do not match', async () => {
    const project = await setup('mixed outlines', {})
    await project.setWidth('D', 'Light', 331)
    const redrawn = (width: number) =>
      glif('D', width).replace(
        '</contour>',
        '<point x="5" y="5" type="line"/></contour>'
      )
    await pushUpstream(project, {
      ...inBoth('glyphs/D.glif', (master) => redrawn(700 + master)),
    })
    const { conflictGroups } = await reportOf(project, 'mixed outlines')
    expect(conflictGroups).toMatchObject([
      { isPartial: true, breaksInterpolation: ['keepLocal'] },
    ])
  })
})
