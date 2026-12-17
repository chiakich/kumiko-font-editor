import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import git from 'isomorphic-git'
import { importUfoWorkspaceEntries } from '@/lib/fontFormats/ufoFormat'
import { writeTextBlob, writeTreeFrom } from '@/lib/git/commitTree'
import { suspendContentHead } from '@/lib/git/contentHead'
import { openGitWorktree } from '@/lib/git/worktree'
import {
  deleteKumikoGlyphRecordBatch,
  listKumikoGlyphRecordsForProject,
  type loadKumikoGlyphRecord,
  makeKumikoGlyphKey,
  loadKumikoProjectRecord,
  saveKumikoGlyphRecord,
  saveKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import { saveProjectDraft } from '@/lib/project/projectRepository'
import { listing, plist } from './collaborationHarness'
import { heads, resetRemote } from './fakeRemote'
import { createMemoryFileStore } from './memoryFileStore'

vi.mock('@/lib/git/remote', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/git/remote')>()),
  ...(await import('./fakeRemote')),
}))

const { applyGitRemoteChanges, buildGitSyncReport, switchGitProjectBranch } =
  await import('@/lib/git/gitSync')

beforeEach(resetRemote)

const MASTERS = ['Light.ufo', 'Bold.ufo']
const NAMES = ['A', 'B', 'C', 'D']
const author = { name: 'Upstream', email: 'upstream@example.test' }

const glif = (name: string, width: number) =>
  `<?xml version='1.0' encoding='UTF-8'?>
<glyph name="${name}" format="2">
  <advance width="${width}"/>
  <outline>
    <contour>
      <point x="0" y="0" type="line"/>
      <point x="${width}" y="0" type="line"/>
      <point x="0" y="${width}" type="line"/>
    </contour>
  </outline>
</glyph>
`
const lib = (names: string[], production: Record<string, string> = {}) =>
  plist(
    `<dict><key>public.glyphOrder</key><array>${names.map((name) => `<string>${name}</string>`).join('')}</array><key>public.postscriptNames</key><dict>${Object.entries(
      production
    )
      .map(([key, value]) => `<key>${key}</key><string>${value}</string>`)
      .join('')}</dict></dict>`
  )
const fileMap = (files: Record<string, string>) =>
  plist(
    `<dict>${Object.entries(files)
      .map(([name, file]) => `<key>${name}</key><string>${file}</string>`)
      .join('')}</dict>`
  )
const fontinfo = (ascender: number, style: string) =>
  plist(
    `<dict><key>unitsPerEm</key><integer>1000</integer><key>ascender</key><integer>${ascender}</integer><key>styleName</key><string>${style}</string></dict>`
  )
const designspace = (maximum: number) =>
  `<designspace format="4.1"><axes><axis tag="wght" name="Weight" minimum="100" default="100" maximum="${maximum}"/></axes><sources><source filename="Light.ufo" name="Light"><location><dimension name="Weight" xvalue="100"/></location></source><source filename="Bold.ufo" name="Bold"><location><dimension name="Weight" xvalue="700"/></location></source></sources></designspace>`
const layercontents = plist(
  '<array><array><string>public.default</string><string>glyphs</string></array><array><string>public.background</string><string>bg</string></array></array>'
)

const BASE: Record<string, string> = {
  'Font.designspace': designspace(700),
  ...Object.fromEntries(
    MASTERS.flatMap((ufo, master) => [
      [
        `${ufo}/metainfo.plist`,
        plist('<dict><key>formatVersion</key><integer>3</integer></dict>'),
      ],
      [`${ufo}/fontinfo.plist`, fontinfo(880, ufo.replace('.ufo', ''))],
      [`${ufo}/lib.plist`, lib(NAMES, { D: 'D.prod' })],
      [`${ufo}/layercontents.plist`, layercontents],
      [`${ufo}/glyphs/contents.plist`, listing(NAMES)],
      ...NAMES.map((name) => [
        `${ufo}/glyphs/${name}.glif`,
        glif(name, 500 + master * 100),
      ]),
      [`${ufo}/bg/contents.plist`, listing(['A', 'B'])],
      [`${ufo}/bg/A.glif`, glif('A', 50)],
      [`${ufo}/bg/B.glif`, glif('B', 50)],
    ])
  ),
}

type Changes = Record<string, string | null>
const inBoth = (path: string, text: (master: number) => string | null) =>
  Object.fromEntries(
    MASTERS.map((ufo, master) => [`${ufo}/${path}`, text(master)])
  )

const setup = async (
  projectId: string,
  changes: Changes,
  files: Changes = BASE
) => {
  const original = Object.fromEntries(
    Object.entries(files).filter(
      (entry): entry is [string, string] => entry[1] !== null
    )
  )
  const store = createMemoryFileStore()
  const worktree = await openGitWorktree({ projectId, store })
  const commit = async (files: Changes, parent: string | null) => {
    const oids = new Map<string, string | null>()
    for (const [path, text] of Object.entries(files)) {
      oids.set(path, text === null ? null : await writeTextBlob(worktree, text))
    }
    return git.commit({
      fs: worktree.fs,
      dir: worktree.dir,
      message: 'commit',
      author: { ...author, timestamp: 1, timezoneOffset: 0 },
      tree: await writeTreeFrom(worktree, parent, oids),
      parent: parent ? [parent] : [],
      noUpdateBranch: true,
    })
  }
  const base = await commit(original, null)
  heads.set('owner/repo:main', base)
  heads.set('owner/repo:other', await commit(changes, base))

  const imported = await importUfoWorkspaceEntries(
    Object.entries(original).map(([relativePath, text]) => ({
      relativePath,
      text,
    })),
    { title: 'Font', sourceFolderName: 'repo' } as never
  )
  await saveProjectDraft({
    id: projectId,
    title: 'Font',
    lastModified: 1,
    createdAt: 1,
    updatedAt: 1,
    sourceName: 'repo',
    sourceType: 'github',
    githubSource: {
      owner: 'owner',
      repo: 'repo',
      ref: 'main',
      defaultBranch: 'main',
      repoUrl: 'https://github.com/owner/repo',
      zipballUrl: 'https://codeload.github.com/owner/repo/zip/main',
      archiveRoot: 'repo-main',
      commitSha: base,
    },
    fontData: imported.fontData,
    projectMetadata: imported.projectMetadata,
    projectSourceData: imported.projectSourceData,
    projectSourceFormat: imported.projectSourceFormat,
    projectRoundTripFormat: 'ufo',
    projectGlyphsPackage: null,
  })
  for (const glyph of await listKumikoGlyphRecordsForProject(projectId)) {
    await saveKumikoGlyphRecord({ ...glyph, syncDirty: 0, exportDirty: 0 })
  }
  await saveKumikoProjectRecord({
    ...(await loadKumikoProjectRecord(projectId))!,
    syncDirty: 0,
  })

  const switchTo = async (branch: string, isFull: boolean) => {
    if (isFull) {
      // Nothing vouches for the records then, so every glyph is read again.
      await suspendContentHead(worktree, base)
    }
    await switchGitProjectBranch({
      target: { projectId, repo: 'owner/repo', branch },
      store,
    })
  }
  const glyphs = async () =>
    new Map(
      (await listKumikoGlyphRecordsForProject(projectId)).map((glyph) => [
        glyph.glyphId,
        glyph,
      ])
    )
  // Bookkeeping that says when or from what text a record was read.
  const content = async () => {
    const dropped = new Set([
      'projectId',
      'updatedAt',
      'syncedAt',
      'exportedDigest',
      'syncedDigest',
      'remoteBlobSha',
      'remoteBlobShaByUfoId',
      'dirty',
    ])
    return JSON.parse(
      JSON.stringify(
        {
          project: await loadKumikoProjectRecord(projectId),
          glyphs: Object.fromEntries([...(await glyphs())].sort()),
        },
        (key, value) =>
          dropped.has(key) || value === null
            ? undefined
            : typeof value === 'string'
              ? value.replaceAll(projectId, 'project')
              : value
      )
    )
  }
  return { switchTo, glyphs, content, worktree, store, commit, base }
}

const SCENARIOS: Record<string, Changes> = {
  'no difference': {},
  'one master edited': { 'Bold.ufo/glyphs/A.glif': glif('A', 777) },
  'a background edited': { 'Light.ufo/bg/B.glif': glif('B', 70) },
  'a background removed': {
    'Light.ufo/bg/B.glif': null,
    'Light.ufo/bg/contents.plist': listing(['A']),
  },
  'a glyph added': {
    ...inBoth('glyphs/E.glif', (master) => glif('E', 300 + master)),
    ...inBoth('glyphs/contents.plist', () => listing([...NAMES, 'E'])),
    ...inBoth('lib.plist', () => lib(['A', 'E', 'B', 'C', 'D'])),
  },
  'a glyph deleted': {
    ...inBoth('glyphs/C.glif', () => null),
    ...inBoth('glyphs/contents.plist', () => listing(['A', 'B', 'D'])),
    ...inBoth('lib.plist', () => lib(['A', 'B', 'D'], { D: 'D.prod' })),
  },
  'a glyph deleted from one master': {
    'Bold.ufo/glyphs/C.glif': null,
    'Bold.ufo/glyphs/contents.plist': listing(['A', 'B', 'D']),
  },
  'a glyph renamed with its file': {
    ...inBoth('glyphs/C.glif', () => null),
    ...inBoth('glyphs/C2.glif', (master) => glif('C2', 500 + master * 100)),
    ...inBoth('glyphs/contents.plist', () => listing(['A', 'B', 'C2', 'D'])),
    ...inBoth('lib.plist', () => lib(['A', 'B', 'C2', 'D'])),
  },
  'a file moved in one master': {
    'Bold.ufo/glyphs/C.glif': null,
    'Bold.ufo/glyphs/moved.glif': glif('C', 640),
    'Bold.ufo/glyphs/contents.plist': fileMap({
      A: 'A.glif',
      B: 'B.glif',
      C: 'moved.glif',
      D: 'D.glif',
    }),
  },
  'a file moved in every master': {
    ...inBoth('glyphs/C.glif', () => null),
    ...inBoth('glyphs/moved.glif', (master) => glif('C', 640 + master)),
    ...inBoth('glyphs/contents.plist', () =>
      fileMap({ A: 'A.glif', B: 'B.glif', C: 'moved.glif', D: 'D.glif' })
    ),
  },
  'a second file for a glyph in one master': {
    'Bold.ufo/glyphs/extra.glif': glif('C', 655),
  },
  'only settings changed': {
    ...inBoth('fontinfo.plist', (master) => fontinfo(900, `M${master}`)),
    ...inBoth('lib.plist', () => lib(['D', 'C', 'B', 'A'], { A: 'A.prod' })),
    ...inBoth('features.fea', () => 'feature liga {} liga;\n'),
    'Font.designspace': designspace(900),
  },
}

describe('switching versions', () => {
  it.each(Object.entries(SCENARIOS))(
    'ends up the same as reading everything: %s',
    async (name, changes) => {
      const id = name.replaceAll(' ', '-')
      const quick = await setup(`quick-${id}`, changes)
      const full = await setup(`full-${id}`, changes)
      const before = await quick.content()

      await quick.switchTo('other', false)
      await full.switchTo('other', true)
      const there = await quick.content()
      expect(there).toEqual(await full.content())
      if (Object.keys(changes).some((path) => !path.endsWith('extra.glif'))) {
        expect(there).not.toEqual(before)
      }

      await quick.switchTo('main', false)
      await full.switchTo('main', true)
      expect(await quick.content()).toEqual(await full.content())
    }
  )

  it.each([100, 700])(
    'keeps the master glyphs open on when the default is %i',
    async (weight) => {
      const p = await setup(
        `default-${weight}`,
        inBoth('glyphs/A.glif', (master) => glif('A', 800 + master)),
        {
          ...BASE,
          'Font.designspace': designspace(700).replace(
            'default="100"',
            `default="${weight}"`
          ),
        }
      )
      const before = (await p.glyphs()).get('A')
      await p.switchTo('other', false)
      const after = (await p.glyphs()).get('A')
      expect(after?.layers).not.toEqual(before?.layers)
      expect(after?.layerOrder).toEqual(before?.layerOrder)
    }
  )

  const backgroundWidths = (
    glyph: Awaited<ReturnType<typeof loadKumikoGlyphRecord>>
  ) =>
    Object.values(glyph?.layers ?? {}).map(
      (layer) => layer.background?.metrics?.width
    )

  // One name sorts before the glyph's own file and one after.
  it.each(['A_under.glif', 'B_under.glif'])(
    'keeps a background filed as %s',
    async (fileName) => {
      const p = await setup(
        `background-${fileName}`,
        { 'Light.ufo/glyphs/B.glif': glif('B', 777) },
        {
          ...Object.fromEntries(
            Object.entries(BASE).filter(([path]) => !path.endsWith('bg/B.glif'))
          ),
          ...inBoth('bg/contents.plist', () =>
            fileMap({ A: 'A.glif', B: fileName })
          ),
          ...inBoth(`bg/${fileName}`, () => glif('B', 50)),
        }
      )
      expect(backgroundWidths((await p.glyphs()).get('B')!)).toEqual([50, 50])
      await p.switchTo('other', false)
      expect(backgroundWidths((await p.glyphs()).get('B')!)).toEqual([50, 50])
      await p.switchTo('main', false)
      expect(backgroundWidths((await p.glyphs()).get('B')!)).toEqual([50, 50])
    }
  )

  it('keeps a glyph whose file moved in every master', async () => {
    const p = await setup('moved', SCENARIOS['a file moved in every master']!)
    const before = await p.glyphs()
    await p.switchTo('other', false)
    const project = await loadKumikoProjectRecord('moved')
    expect([...(await p.glyphs()).keys()].sort()).toEqual(NAMES)
    expect(project?.glyphOrder).toEqual(NAMES)
    expect(
      project?.sourceData?.ufo?.ufos?.map((ufo) => ufo.contents?.C)
    ).toEqual(['moved.glif', 'moved.glif'])
    await p.switchTo('main', false)
    expect([...(await p.glyphs()).keys()]).toEqual([...before.keys()])
  })

  it('brings back a glyph the project lost', async () => {
    const p = await setup('lost', {
      'Bold.ufo/glyphs/A.glif': glif('A', 777),
    })
    await p.switchTo('main', false)
    const project = (await loadKumikoProjectRecord('lost'))!
    await deleteKumikoGlyphRecordBatch([makeKumikoGlyphKey('lost', 'C')])
    await saveKumikoProjectRecord({
      ...project,
      glyphOrder: ['A', 'B', 'D'],
      syncDirty: 0,
    })
    await p.switchTo('other', false)
    expect([...(await p.glyphs()).keys()].sort()).toEqual(NAMES)
  })

  it('reads the other masters of a glyph with an escaped name', async () => {
    const names = [...NAMES, 'x&amp;y']
    const p = await setup(
      'escaped',
      {
        'Bold.ufo/glyphs/other.glif': glif('x&amp;y', 900),
        'Bold.ufo/glyphs/contents.plist': fileMap({
          ...Object.fromEntries(NAMES.map((name) => [name, `${name}.glif`])),
          'x&amp;y': 'other.glif',
        }),
      },
      {
        ...BASE,
        ...inBoth('lib.plist', () => lib(names)),
        'Light.ufo/glyphs/xy.glif': glif('x&amp;y', 300),
        'Light.ufo/glyphs/contents.plist': fileMap({
          ...Object.fromEntries(NAMES.map((name) => [name, `${name}.glif`])),
          'x&amp;y': 'xy.glif',
        }),
      }
    )
    await p.switchTo('other', false)
    const glyph = (await p.glyphs()).get('x&y')
    expect(Object.keys(glyph?.layers ?? {}).sort()).toEqual(['Bold', 'Light'])
  })

  it('keeps a background whose file another glyph would use', async () => {
    const files = { A: 'C.glif', B: 'A_u.glif', C: 'D.glif', D: 'X.glif' }
    const p = await setup(
      'colliding',
      {
        'Bold.ufo/bg/X.glif': null,
        'Bold.ufo/bg/contents.plist': fileMap({
          A: 'C.glif',
          B: 'A_u.glif',
          C: 'D.glif',
        }),
      },
      {
        ...BASE,
        ...inBoth('bg/A.glif', () => null),
        ...inBoth('bg/B.glif', () => null),
        ...inBoth('bg/contents.plist', () => fileMap({})),
        'Bold.ufo/bg/contents.plist': fileMap(files),
        ...Object.fromEntries(
          Object.entries(files).map(([name, file], index) => [
            `Bold.ufo/bg/${file}`,
            glif(name, 50 + index),
          ])
        ),
      }
    )
    for (const branch of ['other', 'other', 'main']) {
      await p.switchTo(branch, false)
      const layers = (await p.glyphs()).get('A')?.layers
      expect(layers?.Bold?.background?.metrics?.width).toBe(50)
    }
  })

  it('deletes a glyph that only an unlisted file still holds', async () => {
    const p = await setup('leftover', SCENARIOS['a glyph deleted']!, {
      ...BASE,
      'Bold.ufo/glyphs/stale.glif': glif('C', 123),
    })
    await p.switchTo('other', false)
    const project = await loadKumikoProjectRecord('leftover')
    expect([...(await p.glyphs()).keys()].sort()).toEqual(['A', 'B', 'D'])
    expect(project?.glyphOrder).toEqual(['A', 'B', 'D'])
    expect(
      project?.sourceData?.ufo?.ufos?.map((ufo) => ufo.contents?.C)
    ).toEqual([undefined, undefined])
  })

  it.each([
    'interrupted',
    'left with a conflict',
    'left with a conflict, then followed by another',
  ])('rereads everything after a pull was %s', async (how) => {
    const id = `pull-${how.length}`
    const p = await setup(id, { 'Light.ufo/glyphs/D.glif': glif('D', 333) })
    await p.switchTo('main', false)
    const upstream = await p.commit(
      {
        'Light.ufo/glyphs/A.glif': glif('A', 777),
        'Light.ufo/glyphs/B.glif': glif('B', 777),
      },
      p.base
    )
    heads.set('owner/repo:main', upstream)
    const widthOf = async (name: string) =>
      (await p.glyphs()).get(name)?.layers?.Light?.metrics?.width
    const original = (await p.glyphs()).get('B')!
    if (how !== 'interrupted') {
      const light = original.layers!.Light!
      await saveKumikoGlyphRecord({
        ...original,
        layers: {
          ...original.layers,
          Light: { ...light, metrics: { ...light.metrics, width: 444 } },
        },
        syncDirty: 1,
      })
    }
    const target = { projectId: id, repo: 'owner/repo', branch: 'main' }
    const pullLatest = async () => {
      const report = await buildGitSyncReport({ target, store: p.store })
      return applyGitRemoteChanges({
        projectId: id,
        report: {
          target: { owner: 'owner', repo: 'repo', ref: 'main' },
          remoteHeadSha: report.remoteHeadSha,
          remoteTreeTruncated: false,
          entries: [],
          conflicts: [],
          remoteChanges: [],
          localChanges: [],
          isUpToDate: false,
        },
        remoteHeadSha: report.remoteHeadSha,
        store: p.store,
      })
    }
    const { writeRef } = git
    const spy =
      how === 'interrupted'
        ? vi
            .spyOn(git, 'writeRef')
            .mockImplementation((input) =>
              input.ref.startsWith('refs/heads/')
                ? Promise.reject(new Error('closed'))
                : writeRef(input)
            )
        : null
    const pull = pullLatest()
    if (spy) {
      await expect(pull).rejects.toThrow('closed')
      spy.mockRestore()
    } else {
      expect((await pull).remainingConflicts).toBe(1)
      // Discards the contested edit so a switch is allowed.
      await saveKumikoGlyphRecord({ ...original, syncDirty: 0 })
    }
    if (how.endsWith('another')) {
      heads.set(
        'owner/repo:main',
        await p.commit(
          {
            'Light.ufo/glyphs/A.glif': glif('A', 500),
            'Light.ufo/glyphs/B.glif': glif('B', 500),
          },
          upstream
        )
      )
      expect((await pullLatest()).remainingConflicts).toBe(0)
    }
    expect(await widthOf('A')).toBe(777)
    await p.switchTo('other', false)
    expect(await widthOf('A')).toBe(500)
    expect(await widthOf('D')).toBe(333)
  })

  it('keeps a glyph order that lists only some glyphs as it was', async () => {
    const id = 'partial-order'
    const p = await setup(id, SCENARIOS['one master edited']!, {
      ...BASE,
      ...inBoth('lib.plist', () => lib(['B', 'A'])),
    })
    const order = async () => (await loadKumikoProjectRecord(id))?.glyphOrder
    const before = await order()
    await p.switchTo('other', false)
    await p.switchTo('main', false)
    expect(await order()).toEqual(before)
  })

  it('leaves glyphs both versions share untouched', async () => {
    const p = await setup('shared', SCENARIOS['one master edited']!)
    const before = await p.glyphs()
    await p.switchTo('other', false)
    const after = await p.glyphs()
    expect(after.get('A')).not.toEqual(before.get('A'))
    for (const name of ['B', 'C', 'D']) {
      expect(after.get(name)).toEqual(before.get(name))
    }
  })
})
