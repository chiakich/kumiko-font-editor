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
import { heads, resetRemote } from './fakeRemote'

vi.mock('@/lib/git/remote', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/git/remote')>()),
  ...(await import('./fakeRemote')),
}))

const {
  BASE,
  MASTERS,
  fileMap,
  fontinfo,
  glif,
  inBoth,
  lib,
  setup,
  summaryOfImport,
} = await import('./multiMasterHarness')
const { buildGitSyncReport } = await import('@/lib/git/gitSync')

type Project = Awaited<ReturnType<typeof setup>>
type Choices = Record<string, SyncConflictResolution>

beforeEach(resetRemote)

const LIGHT = 'Light.ufo/glyphs/D.glif'
const BOLD = 'Bold.ufo/glyphs/D.glif'
const MIXED: [string, Choices][] = [
  ['light kept', { [LIGHT]: 'keepLocal', [BOLD]: 'takeRemote' }],
  ['bold kept', { [LIGHT]: 'takeRemote', [BOLD]: 'keepLocal' }],
]
const listed = (files: Record<string, string>) =>
  inBoth('glyphs/contents.plist', () => fileMap(files))
const REST = { A: 'A.glif', B: 'B.glif', C: 'C.glif' }

const UPSTREAM = {
  'renamed it': {
    ...inBoth('glyphs/D.glif', (master) => glif('D2', 700 + master)),
    ...listed({ ...REST, D2: 'D.glif' }),
  },
  'deleted it': {
    ...inBoth('glyphs/D.glif', () => null),
    ...listed(REST),
  },
  'edited it': inBoth('glyphs/D.glif', (master) => glif('D', 700 + master)),
}

const pushUpstream = async (
  project: Project,
  changes: Record<string, string | null>
) => heads.set('owner/repo:main', await project.commit(changes, project.base))

const reportOf = (project: Project, projectId: string) =>
  buildGitSyncReport({
    target: { projectId, repo: 'owner/repo', branch: 'main' },
    store: project.store,
  })

const chooseAll = async (
  project: Project,
  projectId: string,
  choice: SyncConflictResolution
) => {
  const { conflicts } = await reportOf(project, projectId)
  return project.pull(
    Object.fromEntries(conflicts.map(({ path }) => [path, choice]))
  )
}

// The project, and what the repository holds once everything is sent.
const expectSettled = async (project: Project) => {
  const sent = await project.filesAt(await project.send())
  const { glyphs } = await project.summary()
  expect((await summaryOfImport(sent)).glyphs).toEqual(glyphs)
  return { glyphs, sent }
}

const rename = async (
  projectId: string,
  project: Project,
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

const addGlyph = async (projectId: string, project: Project, name: string) => {
  const template = (await project.glyphs()).get('C')!
  await saveKumikoGlyphRecord({
    ...template,
    glyphId: name,
    name,
    syncDirty: 1,
    sourceData: undefined,
  })
  const record = (await loadKumikoProjectRecord(projectId))!
  await saveKumikoProjectRecord({
    ...record,
    glyphOrder: [...record.glyphOrder, name],
    syncDirty: 1,
  })
}

const addBackground = async (project: Project, name: string) => {
  const glyphs = await project.glyphs()
  const glyph = glyphs.get(name)!
  const { background } = glyphs.get('A')!.layers.Bold!
  await saveKumikoGlyphRecord({
    ...glyph,
    syncDirty: 1,
    updatedAt: glyph.updatedAt + 1,
    layers: {
      ...glyph.layers,
      Bold: { ...glyph.layers.Bold!, background },
    },
  })
}

describe.each(Object.entries(UPSTREAM))(
  'different choices where upstream %s',
  (what, changes) => {
    it.each(
      MIXED.flatMap(([kept, choices]) =>
        ['before a send', 'after a send'].map(
          (when) => [kept, when, choices] as const
        )
      )
    )('change nothing, %s, %s', async (kept, when, choices) => {
      const id = `mixed ${what} ${kept} ${when}`
      const project = await setup(id, {})
      await project.setWidth('D', 'Light', 331)
      await project.setWidth('D', 'Bold', 332)
      if (when === 'after a send') await project.send()
      await pushUpstream(project, changes)
      const before = await project.content()

      expect(await project.pull(choices)).toMatchObject({
        remainingConflicts: 2,
      })
      const after = await project.content()
      expect(after.glyphs.D.layers).toEqual(before.glyphs.D.layers)
      expect(after.glyphs.D2).toBeUndefined()

      expect(await chooseAll(project, id, 'takeRemote')).toMatchObject({
        remainingConflicts: 0,
      })
      const { glyphs } = await expectSettled(project)
      const upstream = (await summaryOfImport({ ...BASE, ...changes })).glyphs
      expect(glyphs).toEqual(upstream)
    })
  }
)

it('leaves a glyph open when only some of its files were decided', async () => {
  const project = await setup('added since', {})
  await project.setWidth('D', 'Light', 331)
  await pushUpstream(project, UPSTREAM['edited it'])
  const { conflictGroups } = await reportOf(project, 'added since')
  expect(conflictGroups.map(({ paths }) => paths)).toEqual([[LIGHT]])

  await project.setWidth('D', 'Bold', 332)
  const result = await project.pull({ [LIGHT]: 'takeRemote' })
  expect(result.remainingConflicts).toBe(2)
  const { layers } = (await project.glyphs()).get('D')!
  expect(layers.Light?.metrics.width).toBe(331)
  expect(layers.Bold?.metrics.width).toBe(332)
})

it.each([
  ['keepLocal', 331, 'Light', 332],
  ['takeRemote', 700, 'Light', 332],
  ['keepLocal', 331, 'Bold', 701],
  ['takeRemote', 700, 'Bold', 701],
] as const)(
  'keeps what one side changed next to the conflict: %s, %i, %s',
  async (choice, light, other, bold) => {
    const id = `partly ${choice} ${other}`
    const project = await setup(id, {})
    const isOurs = bold === 332
    await project.setWidth('D', 'Light', 331)
    if (isOurs) await project.setWidth('D', 'Bold', 332)
    await pushUpstream(project, {
      [LIGHT]: glif('D', 700),
      ...(isOurs ? {} : { [BOLD]: glif('D', 701) }),
    })
    const { conflictGroups } = await reportOf(project, id)
    expect(conflictGroups).toMatchObject([
      {
        glyphNames: ['D'],
        paths: [LIGHT],
        isPartial: true,
        masters: [
          { name: 'Light', isChangedHere: true, isChangedUpstream: true },
          { name: 'Bold', isChangedHere: isOurs, isChangedUpstream: !isOurs },
        ],
      },
    ])
    await chooseAll(project, id, choice)
    const { glyphs } = await expectSettled(project)
    expect(glyphs.D!.layers.Light?.metrics.width).toBe(light)
    expect(glyphs.D!.layers.Bold?.metrics.width).toBe(bold)
  }
)

it('lists one item per glyph and one per project file', async () => {
  const project = await setup('listed', {})
  await project.setWidth('A', 'Light', 331)
  await project.setWidth('A', 'Bold', 332)
  await project.setWidth('D', 'Bold', 333)
  const record = (await loadKumikoProjectRecord('listed'))!
  await saveKumikoProjectRecord({
    ...record,
    lineMetricsHorizontalLayout: { ascender: { value: 700, zone: 0 } },
    syncDirty: 1,
  })
  await pushUpstream(project, {
    ...inBoth('glyphs/A.glif', (master) => glif('A', 700 + master)),
    ...inBoth('glyphs/D.glif', () => null),
    ...listed(REST),
    ...inBoth('fontinfo.plist', (master) =>
      fontinfo(650, MASTERS[master]!.replace('.ufo', ''))
    ),
  })
  const { conflictGroups } = await reportOf(project, 'listed')
  const byKey = Object.fromEntries(
    conflictGroups.map((item) => [item.glyphNames[0] ?? item.paths[0], item])
  )
  expect(Object.keys(byKey).sort()).toEqual([
    'A',
    'Bold.ufo/fontinfo.plist',
    'D',
    'Light.ufo/fontinfo.plist',
  ])
  expect(byKey.A).toMatchObject({ here: 'changed', upstream: 'changed' })
  expect(byKey.A!.paths).toHaveLength(2)
  expect(byKey.D).toMatchObject({ here: 'changed', upstream: 'deleted' })

  // Each project file has a choice of its own.
  await project.pull({
    'Light.ufo/fontinfo.plist': 'takeRemote',
    'Bold.ufo/fontinfo.plist': 'keepLocal',
    ...Object.fromEntries(
      [...byKey.A!.paths, ...byKey.D!.paths].map((path) => [
        path,
        'takeRemote' as const,
      ])
    ),
  })
  const sent = await project.filesAt(await project.send())
  expect(sent['Light.ufo/fontinfo.plist']).toContain('650')
  expect(sent['Bold.ufo/fontinfo.plist']).not.toContain('650')
})

it.each(['before a send', 'after a send'])(
  'treats a glyph renamed on both sides as one, %s',
  async (when) => {
    const id = `renamed twice ${when}`
    const project = await setup(id, {})
    await rename(id, project, 'A', 'L')
    if (when === 'after a send') await project.send()
    await pushUpstream(project, {
      ...inBoth('glyphs/A.glif', (master) => glif('A2', 700 + master)),
      ...inBoth('bg/A.glif', () => glif('A2', 70)),
      ...listed({ A2: 'A.glif', B: 'B.glif', C: 'C.glif', D: 'D.glif' }),
      ...inBoth('bg/contents.plist', () =>
        fileMap({ A2: 'A.glif', B: 'B.glif' })
      ),
    })
    const { conflictGroups } = await reportOf(project, id)
    expect(conflictGroups).toMatchObject([
      {
        glyphNames: ['L'],
        here: 'renamed',
        formerName: 'A',
        upstream: 'renamed',
        upstreamName: 'A2',
      },
    ])
    await chooseAll(project, id, 'takeRemote')
    const { glyphs } = await expectSettled(project)
    expect(Object.keys(glyphs)).toEqual(['A2', 'B', 'C', 'D'])
  }
)

describe('glyphs that swapped files upstream', () => {
  const swap = {
    ...inBoth('glyphs/C.glif', (master) => glif('D', 700 + master)),
    ...inBoth('glyphs/D.glif', (master) => glif('C', 800 + master)),
    ...listed({ ...REST, C: 'D.glif', D: 'C.glif' }),
  }
  it.each(['keepLocal', 'takeRemote'] as const)(
    'are decided together: %s',
    async (choice) => {
      const id = `swapped ${choice}`
      const project = await setup(id, {})
      await project.setWidth('C', 'Bold', 331)
      await project.setWidth('D', 'Bold', 332)
      await pushUpstream(project, swap)
      const { conflicts, conflictGroups } = await reportOf(project, id)
      expect(conflictGroups).toHaveLength(1)
      expect([...conflictGroups[0]!.glyphNames].sort()).toEqual(['C', 'D'])

      const apart = Object.fromEntries(
        conflicts.map(({ path }) => [
          path,
          path.endsWith('/C.glif')
            ? ('takeRemote' as const)
            : ('keepLocal' as const),
        ])
      )
      expect((await project.pull(apart)).remainingConflicts).toBe(4)
      await chooseAll(project, id, choice)
      const { glyphs } = await expectSettled(project)
      expect(Object.keys(glyphs)).toEqual(['A', 'B', 'C', 'D'])
      expect(glyphs.C!.layers.Bold?.metrics.width).toBe(
        choice === 'keepLocal' ? 331 : 801
      )
    }
  )
})

it.each(['before a send', 'after a send'])(
  'leaves no file behind of a glyph that upstream deleted, %s',
  async (when) => {
    const id = `background ${when}`
    const project = await setup(id, {})
    await project.setWidth('D', 'Bold', 333)
    await addBackground(project, 'D')
    if (when === 'after a send') await project.send()
    await pushUpstream(project, UPSTREAM['deleted it'])
    await chooseAll(project, id, 'takeRemote')
    const { sent } = await expectSettled(project)
    expect(
      Object.keys(sent).filter((path) => path.endsWith('/D.glif'))
    ).toEqual([])
  }
)

describe.each(['before a send', 'after a send'])(
  'the same new glyph from both sides, %s',
  (when) => {
    it.each([
      ['keepLocal', 'a new file', 600],
      ['takeRemote', 'a new file', 901],
      ['keepLocal', 'the file of another glyph', 600],
      ['takeRemote', 'the file of another glyph', 901],
    ] as const)('is asked about: %s, %s', async (choice, where, width) => {
      const id = `both added ${when} ${choice} ${where}`
      const project = await setup(id, {})
      await addGlyph(id, project, 'N')
      if (when === 'after a send') await project.send()
      const file = where === 'a new file' ? 'new.glif' : 'D.glif'
      await pushUpstream(project, {
        ...inBoth(`glyphs/${file}`, (master) => glif('N', 900 + master)),
        ...listed({
          ...REST,
          ...(file === 'D.glif' ? {} : { D: 'D.glif' }),
          N: file,
        }),
      })
      const { conflictGroups } = await reportOf(project, id)
      expect(conflictGroups).toHaveLength(1)
      expect(conflictGroups[0]!.glyphNames).toContain('N')

      await chooseAll(project, id, choice)
      const { glyphs } = await expectSettled(project)
      expect(glyphs.N!.layers.Bold?.metrics.width).toBe(width)
      expect(Object.keys(glyphs)).toEqual(
        choice === 'takeRemote' && file === 'D.glif'
          ? ['A', 'B', 'C', 'N']
          : ['A', 'B', 'C', 'D', 'N']
      )
    })
  }
)

describe.each([
  ...Object.entries(UPSTREAM),
  ['edited one that was renamed here', UPSTREAM['edited it']] as const,
])(
  'a pull that leaves another glyph open, where upstream %s',
  (what, changes) => {
    it.each(['before a send', 'after a send'])(
      'does not ask again about what was taken, %s',
      async (when) => {
        const id = `open ${what} ${when}`
        const project = await setup(id, {})
        await project.setWidth('C', 'Light', 331)
        await project.setWidth('D', 'Light', 332)
        if (what.includes('renamed here')) await rename(id, project, 'D', 'L')
        if (when === 'after a send') await project.send()
        await pushUpstream(project, {
          ...changes,
          'Light.ufo/glyphs/C.glif': glif('C', 777),
        })
        const { conflicts } = await reportOf(project, id)
        const result = await project.pull(
          Object.fromEntries(
            conflicts.flatMap(({ path }) =>
              path.endsWith('/D.glif') ? [[path, 'takeRemote' as const]] : []
            )
          )
        )
        expect(result.remainingConflicts).toBe(1)
        const { conflictGroups } = await reportOf(project, id)
        expect(conflictGroups.map(({ glyphNames }) => glyphNames)).toEqual([
          ['C'],
        ])
        await chooseAll(project, id, 'keepLocal')
        const { glyphs } = await expectSettled(project)
        expect(glyphs.C!.layers.Light?.metrics.width).toBe(331)
        expect(glyphs.D?.layers.Light?.metrics.width).toBe(
          what.includes('edited') ? 700 : undefined
        )
      }
    )
  }
)

describe('the production name of a glyph renamed here', () => {
  it.each([
    ['takeRemote', ['A', 'B', 'C', 'D'], 'D'],
    ['keepLocal', ['A', 'B', 'C', 'L'], 'L'],
  ] as const)(
    'stays with the one side when upstream moved it: %s',
    async (choice, names, name) => {
      const id = `moved ${choice}`
      const project = await setup(id, {})
      await rename(id, project, 'D', 'L')
      await pushUpstream(project, {
        ...inBoth('glyphs/D.glif', () => null),
        ...inBoth('glyphs/moved.glif', (master) => glif('D', 800 + master)),
        ...listed({ ...REST, D: 'moved.glif' }),
      })
      const { conflictGroups } = await reportOf(project, id)
      expect(conflictGroups).toMatchObject([
        { glyphNames: ['L'], formerName: 'D', upstream: 'changed' },
      ])
      const paths = conflictGroups[0]!.paths
      const mixed = { [paths[0]!]: 'takeRemote', [paths[1]!]: 'keepLocal' }
      await project.pull(mixed as Choices)
      expect([...(await project.glyphs()).keys()].sort()).toEqual([
        'A',
        'B',
        'C',
        'L',
      ])
      await chooseAll(project, id, choice)
      const { glyphs } = await expectSettled(project)
      expect(Object.keys(glyphs)).toEqual(names)
      expect(glyphs[name]!.production).toBe('D.prod')
    }
  )

  it('does not go to a new glyph of the name it was sent under', async () => {
    const project = await setup('name used again', {})
    await rename('name used again', project, 'D', 'L')
    await project.send()
    await rename('name used again', project, 'L', 'M')
    await pushUpstream(project, {
      ...inBoth('glyphs/new.glif', (master) => glif('L', 800 + master)),
      ...listed({ ...REST, D: 'D.glif', L: 'new.glif' }),
      ...inBoth('lib.plist', () =>
        lib(['A', 'B', 'C', 'D', 'L'], { D: 'D.prod' })
      ),
    })
    await chooseAll(project, 'name used again', 'takeRemote')
    const { glyphs } = await expectSettled(project)
    expect(glyphs.L!.production).toBeNull()
    expect(glyphs.M!.production).toBe('D.prod')
  })
})

describe('a background removed here from a glyph that upstream renamed', () => {
  const removeBackground = async (project: Project) => {
    const glyph = (await project.glyphs()).get('A')!
    await saveKumikoGlyphRecord({
      ...glyph,
      syncDirty: 1,
      updatedAt: glyph.updatedAt + 1,
      layers: {
        ...glyph.layers,
        Bold: { ...glyph.layers.Bold!, background: null },
      },
    })
  }
  const files = { B: 'B.glif', C: 'C.glif', D: 'D.glif' }
  const changes = {
    ...inBoth('glyphs/A.glif', (master) => glif('A2', 700 + master)),
    ...inBoth('bg/A.glif', () => glif('A2', 50)),
    ...listed({ ...files, A2: 'A.glif' }),
    ...inBoth('bg/contents.plist', () =>
      fileMap({ A2: 'A.glif', B: 'B.glif' })
    ),
  }

  it.each([
    ['keepLocal', 'A', false],
    ['takeRemote', 'A2', true],
  ] as const)('is decided with the name: %s', async (choice, name, hasIt) => {
    const id = `background ${choice}`
    const project = await setup(id, {})
    await removeBackground(project)
    await pushUpstream(project, changes)
    await project.pull({})
    expect([...(await project.glyphs()).keys()]).toContain('A')
    await chooseAll(project, id, choice)
    const { glyphs } = await expectSettled(project)
    expect(Object.keys(glyphs).sort()).toEqual([name, 'B', 'C', 'D'])
    expect(Boolean(glyphs[name]!.layers.Bold!.background)).toBe(hasIt)
  })
})
