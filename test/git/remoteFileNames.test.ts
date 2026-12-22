import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import git from 'isomorphic-git'
import { moveContentHead, resolveHeadSha } from '@/lib/git/contentHead'
import { compareWithRemote } from '@/lib/git/remoteComparison'
import {
  loadKumikoProjectRecord,
  saveKumikoGlyphRecord,
  saveKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import { listing, plist } from './collaborationHarness'
import { heads, resetRemote } from './fakeRemote'

vi.mock('@/lib/git/remote', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/git/remote')>()),
  ...(await import('./fakeRemote')),
}))

const {
  BASE,
  MASTERS,
  NAMES,
  fileMap,
  glif,
  inBoth,
  lib,
  setup,
  summaryOfImport,
} = await import('./multiMasterHarness')
type Changes = Record<string, string | null>
type Project = Awaited<ReturnType<typeof setup>>

beforeEach(resetRemote)

const PLAIN = Object.fromEntries(NAMES.map((name) => [name, `${name}.glif`]))
const composite = (name: string, base: string, width: number) =>
  glif(name, width).replace(
    /<outline>[^]*<\/outline>/,
    `<outline><component base="${base}" xOffset="20"/></outline>`
  )

const expectImported = async (p: Project, files: Changes) =>
  expect(await p.summary()).toEqual(await summaryOfImport(files))

// After a pull, HEAD and the project must tell the same story.
const expectSettled = async (p: Project, projectId: string) => {
  const head = (await resolveHeadSha(p.worktree))!
  const expected = await summaryOfImport(await p.filesAt(head))
  const actual = await p.summary()
  // An import leaves out of the order whatever lib.plist does not list.
  const listed = new Set(expected.order)
  expect({
    ...actual,
    order: actual.order.filter((name) => listed.has(name)),
  }).toEqual(expected)
  const { local } = await compareWithRemote({
    worktree: p.worktree,
    projectId,
    remoteHeadSha: head,
  })
  expect([...local.oids.keys()]).toEqual([])
}

const RENAMED_IN_PLACE: Changes = {
  ...inBoth('glyphs/C.glif', (master) => glif('C2', 500 + master * 100)),
  ...inBoth('glyphs/contents.plist', () =>
    fileMap({ A: 'A.glif', B: 'B.glif', C2: 'C.glif', D: 'D.glif' })
  ),
  ...inBoth('lib.plist', () => lib(['A', 'B', 'C2', 'D'], { D: 'D.prod' })),
}
const MOVED: Changes = {
  ...inBoth('glyphs/C.glif', () => null),
  ...inBoth('glyphs/moved.glif', (master) => glif('C', 640 + master)),
  ...inBoth('glyphs/contents.plist', () =>
    fileMap({ ...PLAIN, C: 'moved.glif' })
  ),
}
const NAMES_SWAPPED: Changes = {
  ...inBoth('glyphs/C.glif', () => glif('D', 910)),
  ...inBoth('glyphs/D.glif', () => glif('C', 920)),
  ...inBoth('glyphs/contents.plist', () =>
    fileMap({ ...PLAIN, C: 'D.glif', D: 'C.glif' })
  ),
}
const CROSSED_BACKGROUNDS = {
  ...BASE,
  ...inBoth('bg/A.glif', () => glif('B', 61)),
  ...inBoth('bg/B.glif', () => glif('A', 62)),
  ...inBoth('bg/contents.plist', () => fileMap({ A: 'B.glif', B: 'A.glif' })),
} as Record<string, string>

const SWITCHES: Record<string, { files?: Changes; changes: Changes }> = {
  'a leftover file that sorts last': {
    files: { ...BASE, 'Bold.ufo/glyphs/zz.glif': glif('C', 123) },
    changes: { 'Bold.ufo/glyphs/A.glif': glif('A', 777) },
  },
  'a leftover file of a changed glyph': {
    files: { ...BASE, 'Bold.ufo/glyphs/zz.glif': glif('C', 123) },
    changes: { 'Bold.ufo/glyphs/C.glif': glif('C', 777) },
  },
  'a file no longer listed': {
    changes: {
      ...inBoth('glyphs/contents.plist', () => listing(['A', 'B', 'D'])),
      ...inBoth('lib.plist', () => lib(['A', 'B', 'D'], { D: 'D.prod' })),
    },
  },
  'a glyph renamed in its file': { changes: RENAMED_IN_PLACE },
  'two glyphs trading files': { changes: NAMES_SWAPPED },
  'backgrounds filed under each other': {
    files: CROSSED_BACKGROUNDS,
    changes: {
      'Bold.ufo/bg/A.glif': null,
      'Bold.ufo/bg/contents.plist': fileMap({ A: 'B.glif' }),
    },
  },
  'a background replaced in its file': {
    files: CROSSED_BACKGROUNDS,
    changes: {
      'Bold.ufo/bg/A.glif': glif('C', 77),
      'Bold.ufo/bg/contents.plist': fileMap({ A: 'B.glif', C: 'A.glif' }),
    },
  },
  'backgrounds trading files': {
    files: CROSSED_BACKGROUNDS,
    changes: {
      'Bold.ufo/bg/A.glif': glif('A', 62),
      'Bold.ufo/bg/B.glif': glif('B', 61),
      'Bold.ufo/bg/contents.plist': listing(['A', 'B']),
    },
  },
  'a composite whose base goes away': {
    files: {
      ...BASE,
      ...inBoth('glyphs/C.glif', () => composite('C', 'B', 600)),
      ...inBoth('bg/A.glif', () => composite('A', 'C', 600)),
    },
    changes: {
      ...inBoth('glyphs/B.glif', () => null),
      ...inBoth('bg/B.glif', () => null),
      ...inBoth('bg/contents.plist', () => listing(['A'])),
      ...inBoth('glyphs/contents.plist', () => listing(['A', 'C', 'D'])),
      ...inBoth('lib.plist', () => lib(['A', 'C', 'D'], { D: 'D.prod' })),
    },
  },
  'the base of a composite edited': {
    files: {
      ...BASE,
      ...inBoth('glyphs/C.glif', () => composite('C', 'B', 600)),
      ...inBoth('glyphs/D.glif', () => composite('D', 'C', 600)),
    },
    changes: inBoth('glyphs/B.glif', () => glif('B', 333)),
  },
  'a composite edited': {
    files: {
      ...BASE,
      ...inBoth('glyphs/C.glif', () => composite('C', 'B', 600)),
    },
    changes: inBoth('glyphs/C.glif', () => composite('C', 'B', 700)),
  },
}

describe('switching gives what an import would', () => {
  it.each(Object.entries(SWITCHES))('%s', async (name, scenario) => {
    const files = scenario.files ?? BASE
    const p = await setup(name.replaceAll(' ', '-'), scenario.changes, files)
    for (const [branch, expected] of [
      ['other', { ...files, ...scenario.changes }],
      ['main', files],
      ['main', files],
    ] as const) {
      await p.switchTo(branch, false)
      await expectImported(p, expected)
    }
  })

  it.each(Object.entries(SWITCHES))(
    'in a project saved before background names were kept: %s',
    async (name, scenario) => {
      const files = scenario.files ?? BASE
      const id = `old-${name.replaceAll(' ', '-')}`
      const p = await setup(id, scenario.changes, files)
      await p.forgetBackgroundNames()
      await p.switchTo('other', false)
      await expectImported(p, { ...files, ...scenario.changes })
      await p.switchTo('main', false)
      await expectImported(p, files)
    }
  )

  it('updates composites in a font with a single master', async () => {
    const only = (files: Changes) =>
      Object.fromEntries(
        Object.entries(files).filter(([path]) => path.startsWith('Light.ufo/'))
      )
    const files = only(SWITCHES['the base of a composite edited']!.files!)
    const changes = only(SWITCHES['the base of a composite edited']!.changes)
    const p = await setup('single', changes, files)
    await p.switchTo('other', false)
    await expectImported(p, { ...files, ...changes })
  })

  it.each(['default', 'background'])(
    'refuses when the %s layer lives in another folder',
    async (layer) => {
      const [from, to] = layer === 'default' ? ['glyphs', 'main'] : ['bg', 'bk']
      const changes: Changes = inBoth('layercontents.plist', () =>
        plist(
          `<array><array><string>public.default</string><string>${layer === 'default' ? to : 'glyphs'}</string></array><array><string>public.background</string><string>${layer === 'default' ? 'bg' : to}</string></array></array>`
        )
      )
      for (const [path, text] of Object.entries(BASE)) {
        if (path.includes(`/${from}/`)) {
          changes[path] = null
          changes[path.replace(`/${from}/`, `/${to}/`)] = text
        }
      }
      const p = await setup(`moved-${layer}`, changes)
      const before = await p.summary()
      await expect(p.switchTo('other', false)).rejects.toThrow('重新匯入')
      expect(await p.summary()).toEqual(before)

      heads.set('owner/repo:main', await p.commit(changes, p.base))
      await expect(p.pull()).rejects.toThrow('重新匯入')
      expect(await p.summary()).toEqual(before)
    }
  )
})

describe('pulling keeps the project and HEAD the same', () => {
  it.each([
    ['a rename in place', RENAMED_IN_PLACE],
    ['moved files', MOVED],
    ['traded files', NAMES_SWAPPED],
    ['an unlisted new file', { 'Bold.ufo/glyphs/zz.glif': glif('C', 123) }],
    ['an unlisted glyph', SWITCHES['a file no longer listed']!.changes],
  ] as const)('%s', async (name, changes) => {
    const id = `pull-${name.replaceAll(' ', '-')}`
    const p = await setup(id, {})
    heads.set('owner/repo:main', await p.commit(changes, p.base))
    await p.pull()
    await expectSettled(p, id)
    await expectImported(p, { ...BASE, ...changes })
  })

  it.each([
    ['a rename in place', RENAMED_IN_PLACE],
    ['moved files', MOVED],
    ['an unlisted glyph', SWITCHES['a file no longer listed']!.changes],
  ] as const)('%s, on top of a sent draft', async (name, changes) => {
    const id = `draft-${name.replaceAll(' ', '-')}`
    const p = await setup(id, {})
    await p.setWidth('A', 'Light', 444)
    await p.send()
    heads.set('owner/repo:main', await p.commit(changes, p.base))
    await p.pull()
    await expectSettled(p, id)
    expect((await p.glyphs()).get('A')?.layers.Light?.metrics.width).toBe(444)
  })

  it.each(['keepLocal', 'takeRemote'] as const)(
    'applies %s to a glyph edited here and moved upstream',
    async (choice) => {
      for (const isSent of [false, true]) {
        const id = `${choice}-${isSent}`
        resetRemote()
        const p = await setup(id, {})
        await p.setWidth('C', 'Light', 444)
        if (isSent) {
          await p.send()
        }
        heads.set('owner/repo:main', await p.commit(MOVED, p.base))
        const { entries } = await compareWithRemote({
          worktree: p.worktree,
          projectId: id,
          remoteHeadSha: heads.get('owner/repo:main')!,
        })
        const result = await p.pull(
          Object.fromEntries(
            entries
              .filter((entry) => entry.status === 'conflict')
              .map((entry) => [entry.path, choice])
          )
        )
        expect(result.remainingConflicts).toBe(0)
        const width = async () =>
          (await p.glyphs()).get('C')?.layers.Light?.metrics.width
        expect(await width()).toBe(choice === 'keepLocal' ? 444 : 640)
        if (choice === 'keepLocal' && !isSent) {
          await p.send()
        }
        expect(await width()).toBe(choice === 'keepLocal' ? 444 : 640)
        await expectSettled(p, id)
      }
    }
  )

  it.each(
    (['keepLocal', 'takeRemote'] as const).flatMap((choice) =>
      [false, true].flatMap((isSent) =>
        Object.entries({ NAMES_SWAPPED, RENAMED_IN_PLACE }).map(
          ([name, changes]) => ({ choice, isSent, name, changes })
        )
      )
    )
  )(
    'settles $name with $choice, sent: $isSent',
    async ({ choice, isSent, name, changes }) => {
      const id = `${name}-${choice}-${isSent}`
      const p = await setup(id, {})
      await p.setWidth('C', 'Light', 444)
      if (isSent) {
        await p.send()
      }
      heads.set('owner/repo:main', await p.commit(changes, p.base))
      const { entries } = await compareWithRemote({
        worktree: p.worktree,
        projectId: id,
        remoteHeadSha: heads.get('owner/repo:main')!,
      })
      await p.pull(
        Object.fromEntries(
          entries
            .filter((entry) => entry.status === 'conflict')
            .map((entry) => [entry.path, choice])
        )
      )
      const light = (await p.glyphs()).get('C')?.layers.Light?.metrics.width
      if (choice === 'keepLocal') {
        expect(light).toBe(444)
        if (!isSent) {
          await p.send()
        }
      }
      await expectSettled(p, id)
    }
  )

  it('asks once about a glyph edited here and moved upstream', async () => {
    const p = await setup('undecided', {})
    await p.setWidth('C', 'Light', 444)
    heads.set('owner/repo:main', await p.commit(MOVED, p.base))
    await p.pull()
    const glyph = (await p.glyphs()).get('C')
    expect(glyph?.layers.Light?.metrics.width).toBe(444)
  })

  it('keeps an unsent glyph the remote has never heard of', async () => {
    const p = await setup('unsent', {})
    const template = (await p.glyphs()).get('C')!
    await saveKumikoGlyphRecord({
      ...template,
      glyphId: 'E',
      name: 'E',
      syncDirty: 1,
      sourceData: undefined,
    })
    heads.set('owner/repo:main', await p.commit(RENAMED_IN_PLACE, p.base))
    await p.pull()
    expect([...(await p.glyphs()).keys()].sort()).toEqual([
      'A',
      'B',
      'C2',
      'D',
      'E',
    ])
  })
})

describe('merging around a file nothing lists', () => {
  const zz = 'Bold.ufo/glyphs/zz.glif'
  const listed = inBoth('glyphs/contents.plist', (master) =>
    fileMap({ ...PLAIN, Z: master === 0 ? 'Z.glif' : 'zz.glif' })
  )
  it.each<[string, Changes]>([
    [
      'edits and lists it',
      {
        [zz]: glif('Z', 456),
        'Light.ufo/glyphs/Z.glif': glif('Z', 400),
        ...listed,
      },
    ],
    ['lists it', { 'Light.ufo/glyphs/Z.glif': glif('Z', 400), ...listed }],
    ['deletes it', { [zz]: null }],
    ['edits it', { [zz]: glif('Z', 456) }],
  ])('follows upstream when it %s', async (name, changes) => {
    const id = `zz-${name.replaceAll(' ', '-')}`
    const files = { ...BASE, [zz]: glif('Z', 123) }
    const p = await setup(id, {}, files)
    await p.setWidth('A', 'Light', 444)
    await p.send()
    heads.set('owner/repo:main', await p.commit(changes, p.base))
    await p.pull()
    const merged = await p.filesAt((await resolveHeadSha(p.worktree))!)
    expect(merged[zz]).toBe({ ...files, ...changes }[zz] ?? undefined)
    await expectSettled(p, id)
  })

  it('keeps one only the draft has', async () => {
    const p = await setup('zz-draft', {})
    await p.setWidth('A', 'Light', 444)
    const sent = await p.send()
    const draft = await p.commit({ [zz]: glif('Z', 123) }, sent)
    await moveContentHead(p.worktree, 'draft', draft)
    heads.set(
      'owner/repo:main',
      await p.commit({ 'Bold.ufo/glyphs/B.glif': glif('B', 777) }, p.base)
    )
    await p.pull()
    const merged = await p.filesAt((await resolveHeadSha(p.worktree))!)
    expect(merged[zz]).toBe(glif('Z', 123))
  })
})

describe('a glyph filed differently in each master', () => {
  const inBold = (names: Record<string, string>) => ({
    'Bold.ufo/glyphs/contents.plist': fileMap({ ...PLAIN, ...names }),
  })
  const MOVED_IN_BOLD: Changes = {
    'Bold.ufo/glyphs/C.glif': null,
    'Bold.ufo/glyphs/moved.glif': glif('C', 640),
    ...inBold({ C: 'moved.glif' }),
  }

  it.each(['imported', 'pulled'])('survives a send once %s', async (how) => {
    const id = `uneven-${how}`
    const after = { ...BASE, ...MOVED_IN_BOLD }
    const p = await setup(id, {}, how === 'imported' ? after : BASE)
    if (how === 'pulled') {
      heads.set('owner/repo:main', await p.commit(MOVED_IN_BOLD, p.base))
      await p.pull()
    }
    await p.setWidth('A', 'Light', 444)
    const files = await p.filesAt(await p.send())
    expect(Object.keys(files).sort()).toEqual(
      Object.keys(after)
        .filter((path) => after[path as keyof typeof after] !== null)
        .sort()
    )
    await expectSettled(p, id)
  })

  it('never writes over the file another glyph has there', async () => {
    const id = 'uneven-traded'
    const p = await setup(
      id,
      {},
      {
        ...BASE,
        'Bold.ufo/glyphs/moved.glif': glif('C', 640),
        'Bold.ufo/glyphs/C.glif': glif('D', 910),
        'Bold.ufo/glyphs/D.glif': null,
        ...inBold({ C: 'moved.glif', D: 'C.glif' }),
      }
    )
    await p.setWidth('C', 'Light', 444)
    const files = await p.filesAt(await p.send())
    expect(files['Bold.ufo/glyphs/C.glif']).toContain('<glyph name="D"')
    await expectSettled(p, id)
  })
})

describe('backgrounds filed under another name', () => {
  it.each([false, true])(
    'keeps one when upstream renamed a glyph kept by an older project, after an empty pull: %s',
    async (hasEmptyPull) => {
      const id = `old-kept-${hasEmptyPull}`
      const p = await setup(id, {})
      await p.forgetBackgroundNames()
      await p.setWidth('A', 'Light', 444)
      const sent = await p.send()
      if (hasEmptyPull) {
        heads.set('owner/repo:main', sent)
        await p.pull()
      }
      const renamed: Changes = {
        ...inBoth('glyphs/A.glif', (master) => glif('AA', 500 + master * 100)),
        ...inBoth('bg/A.glif', () => glif('AA', 50)),
        ...inBoth('glyphs/contents.plist', () =>
          fileMap({ AA: 'A.glif', B: 'B.glif', C: 'C.glif', D: 'D.glif' })
        ),
        ...inBoth('bg/contents.plist', () =>
          fileMap({ AA: 'A.glif', B: 'B.glif' })
        ),
        ...inBoth('lib.plist', () => lib(['AA', 'B', 'C', 'D'])),
      }
      const remoteHeadSha = await p.commit(renamed, p.base)
      heads.set('owner/repo:main', remoteHeadSha)
      const { entries } = await compareWithRemote({
        worktree: p.worktree,
        projectId: id,
        remoteHeadSha,
      })
      await p.pull(
        Object.fromEntries(
          entries
            .filter((entry) => entry.status === 'conflict')
            .map((entry) => [entry.path, 'keepLocal' as const])
        )
      )
      await p.setWidth('D', 'Light', 333)
      const files = await p.filesAt(await p.send())
      for (const ufo of MASTERS) {
        expect(files[`${ufo}/bg/A.glif`]).toContain('<glyph name="A"')
      }
      await expectSettled(p, id)
    }
  )

  it('keeps a project edit saved while an older project is compared', async () => {
    const p = await setup('old-edited', {})
    await p.forgetBackgroundNames()
    heads.set(
      'owner/repo:main',
      await p.commit({ 'Bold.ufo/glyphs/B.glif': glif('B', 777) }, p.base)
    )
    const { findMergeBase } = git
    const spy = vi
      .spyOn(git, 'findMergeBase')
      .mockImplementationOnce(async (input) => {
        const project = (await loadKumikoProjectRecord('old-edited'))!
        await saveKumikoProjectRecord({
          ...project,
          title: 'Edited',
          syncDirty: 1,
        })
        return findMergeBase(input)
      })
    await p.pull()
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
    const project = await loadKumikoProjectRecord('old-edited')
    expect([project?.title, project?.syncDirty]).toEqual(['Edited', 1])
    expect(
      project?.sourceData?.ufo?.ufos?.map((ufo) => ufo.backgroundContents)
    ).toEqual(MASTERS.map(() => ({ bg: { A: 'A.glif', B: 'B.glif' } })))
  })

  it('keeps crossed ones when an older project sends first', async () => {
    const p = await setup('old-crossed', {}, CROSSED_BACKGROUNDS)
    await p.forgetBackgroundNames()
    await p.setWidth('A', 'Light', 444)
    const files = await p.filesAt(await p.send())
    expect(files['Bold.ufo/bg/A.glif']).toContain('<glyph name="B"')
    expect(files['Bold.ufo/bg/B.glif']).toContain('<glyph name="A"')
  })

  it('sends nothing from a project saved before names were kept', async () => {
    const p = await setup('old-send', {})
    await p.forgetBackgroundNames()
    const unsentAgainst = async (remoteHeadSha: string) => {
      const { local } = await compareWithRemote({
        worktree: p.worktree,
        projectId: 'old-send',
        remoteHeadSha,
      })
      return [...local.oids.keys()]
    }
    expect(await unsentAgainst(p.base)).toEqual([])
    await p.setWidth('A', 'Light', 444)
    const sent = await p.send()
    expect(await unsentAgainst(sent)).toEqual([])
    expect(Object.keys(await p.filesAt(sent)).sort()).toEqual(
      Object.keys(BASE).sort()
    )
  })

  it.each(['edited', 'removed'])('pulls one that was %s', async (how) => {
    const id = `crossed-pull-${how}`
    const p = await setup(id, {}, CROSSED_BACKGROUNDS)
    const changes: Changes =
      how === 'edited'
        ? { 'Bold.ufo/bg/A.glif': glif('B', 99) }
        : {
            'Bold.ufo/bg/A.glif': null,
            'Bold.ufo/bg/contents.plist': fileMap({ A: 'B.glif' }),
          }
    heads.set('owner/repo:main', await p.commit(changes, p.base))
    await p.pull()
    await expectSettled(p, id)
    await expectImported(p, { ...CROSSED_BACKGROUNDS, ...changes })
  })

  it('removes the file of a background cleared here', async () => {
    const id = 'crossed-clear'
    const p = await setup(id, {}, CROSSED_BACKGROUNDS)
    const glyph = (await p.glyphs()).get('B')!
    await saveKumikoGlyphRecord({
      ...glyph,
      syncDirty: 1,
      layers: {
        ...glyph.layers,
        Bold: { ...glyph.layers.Bold!, background: null },
      },
    })
    const files = await p.filesAt(await p.send())
    expect(files['Bold.ufo/bg/A.glif']).toBeUndefined()
    expect(files['Bold.ufo/bg/B.glif']).toContain('<glyph name="A"')
    await expectSettled(p, id)
  })

  it('sends only the glyph that was edited', async () => {
    const id = 'crossed-send'
    const p = await setup(id, {}, CROSSED_BACKGROUNDS)
    await p.setWidth('A', 'Light', 444)
    const sent = await p.send()
    const files = await p.filesAt(sent)
    const changed = Object.keys({ ...files, ...CROSSED_BACKGROUNDS }).filter(
      (path) => files[path] !== CROSSED_BACKGROUNDS[path]
    )
    // Rewriting A restyles its files, the background filed as B.glif included.
    expect(changed.sort()).toEqual(
      MASTERS.flatMap((ufo) => [
        `${ufo}/bg/B.glif`,
        `${ufo}/glyphs/A.glif`,
      ]).sort()
    )
    for (const path of changed) {
      expect(files[path]).toContain('<glyph name="A"')
    }
    await expectSettled(p, id)
  })

  it('gives a new background a file no other one uses', async () => {
    const id = 'crossed-new'
    const p = await setup(
      id,
      {},
      {
        ...BASE,
        ...inBoth('bg/B.glif', () => null),
        ...inBoth('bg/C.glif', () => glif('A', 62)),
        ...inBoth('bg/A.glif', () => null),
        ...inBoth('bg/contents.plist', () => fileMap({ A: 'C.glif' })),
      }
    )
    const glyph = (await p.glyphs()).get('C')!
    const light = glyph.layers.Light!
    await saveKumikoGlyphRecord({
      ...glyph,
      syncDirty: 1,
      layers: {
        ...glyph.layers,
        Light: {
          ...light,
          background: {
            paths: light.paths,
            componentRefs: [],
            anchors: [],
            guidelines: [],
            metrics: light.metrics,
          },
        },
      },
    })
    await p.send()
    await expectSettled(p, id)
  })
})
