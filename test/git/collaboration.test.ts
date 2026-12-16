import 'fake-indexeddb/auto'

import { beforeEach, describe, expect, it, vi } from 'vitest'
import git from 'isomorphic-git'
import { defaultFontSource } from '@/lib/fontFormats/fontInfoSettings'
import { openGitWorktree } from '@/lib/git/worktree'
import {
  readTreeOids,
  writeTextBlob,
  writeTreeFrom,
} from '@/lib/git/commitTree'
import { saveProjectDraft } from '@/lib/project/projectRepository'
import {
  loadKumikoGlyphRecord,
  loadKumikoProjectRecord,
  makeKumikoGlyphKey,
  saveKumikoGlyphRecord,
  saveKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import type { SyncConflictResolution } from '@/lib/github/sync/types'
import { createMemoryFileStore } from './memoryFileStore'

vi.stubGlobal('self', { location: { origin: 'https://kumiko.test' } })

const heads = new Map<string, string>()
const pushBranch = vi.fn(async () => ({ ok: true }))
vi.mock('@/lib/git/remote', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/git/remote')>()),
  fetchRemoteBranch: async (input: { repo: string; branch: string }) => {
    const remoteHeadSha = heads.get(`${input.repo}:${input.branch}`)
    if (!remoteHeadSha) {
      throw new Error('missing branch')
    }
    return { remoteHeadSha, mergeBaseSha: null, localHeadSha: null }
  },
  pushBranch: () => pushBranch(),
}))

const {
  applyGitRemoteChanges,
  buildGitSyncReport,
  commitAndPushProject,
  markGitCommitSynced,
  updateGitDraftFromUpstream,
} = await import('@/lib/git/gitSync')

const UFO = 'Font.ufo'
const UPSTREAM = 'owner/repo:main'
const author = { name: 'Contributor', email: 'contributor@example.test' }

const plist = (body: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
${body}
</plist>
`
const listing = (names: string[]) =>
  plist(
    `<dict>${names.map((name) => `<key>${name}</key><string>${name}.glif</string>`).join('')}</dict>`
  )
const lib = (names: string[]) =>
  plist(
    `<dict><key>public.glyphOrder</key><array>${names.map((name) => `<string>${name}</string>`).join('')}</array></dict>`
  )
const glif = (name: string, width: number) =>
  `<?xml version='1.0' encoding='UTF-8'?>
<glyph name="${name}" format="2">
  <advance width="${width}"/>
  <outline>
  </outline>
</glyph>
`

const NAMES = ['aaa1', 'aaa5', 'bbb1']

const setup = async (projectId: string) => {
  const store = createMemoryFileStore()
  const worktree = await openGitWorktree({ projectId, store })

  // A commit someone else merged, optionally on top of one of ours.
  const commitUpstream = async (
    files: Record<string, string | null>,
    parents = heads.has(UPSTREAM) ? [heads.get(UPSTREAM)!] : []
  ) => {
    const changes = new Map<string, string | null>()
    for (const [path, text] of Object.entries(files)) {
      changes.set(
        path,
        text === null ? null : await writeTextBlob(worktree, text)
      )
    }
    const sha = await git.commit({
      fs: worktree.fs,
      dir: worktree.dir,
      message: 'upstream',
      author,
      tree: await writeTreeFrom(worktree, parents[0] ?? null, changes),
      parent: parents,
      noUpdateBranch: true,
    })
    heads.set(UPSTREAM, sha)
    return sha
  }

  const base = await commitUpstream({
    'README.md': '# Font\n',
    [`${UFO}/lib.plist`]: lib(NAMES),
    [`${UFO}/glyphs/contents.plist`]: listing(NAMES),
    ...Object.fromEntries(
      NAMES.map((name) => [`${UFO}/glyphs/${name}.glif`, glif(name, 500)])
    ),
    [`${UFO}/bg/contents.plist`]: listing(['aaa1']),
    [`${UFO}/bg/aaa1.glif`]: glif('aaa1', 100),
  })

  const layer = (width: number) => ({
    paths: [],
    componentRefs: [],
    anchors: [],
    guidelines: [],
    metrics: { width, lsb: 0, rsb: width },
  })
  const glyph = (id: string, hasBackground = false) => ({
    id,
    name: id,
    unicodes: [],
    // A single-UFO import keys its layer by UFO id, not by UFO layer name.
    activeLayerId: UFO,
    layerOrder: [UFO],
    layers: {
      [UFO]: {
        id: UFO,
        name: 'Regular',
        type: 'master' as const,
        associatedMasterId: UFO,
        ...layer(500),
        background: hasBackground ? layer(100) : null,
      },
    },
  })

  await saveProjectDraft({
    id: projectId,
    title: 'Font',
    lastModified: 1,
    createdAt: 1,
    updatedAt: 1,
    sourceName: UFO,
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
    fontData: {
      sources: { [UFO]: defaultFontSource(UFO, 'Regular') },
      glyphOrder: [...NAMES],
      glyphs: Object.fromEntries(
        NAMES.map((name) => [name, glyph(name, name === 'aaa1')])
      ),
    },
    projectMetadata: null,
    projectSourceData: {
      ufo: {
        designspace: null,
        designspacePath: null,
        lastSync: null,
        ufos: [
          {
            ufoId: UFO,
            relativePath: UFO,
            defaultLayerId: 'public.default',
            layers: [
              { layerId: 'public.default', glyphDir: 'glyphs' },
              { layerId: 'public.background', glyphDir: 'bg' },
            ],
            contents: Object.fromEntries(
              NAMES.map((name) => [name, `${name}.glif`])
            ),
            glyphOrder: [...NAMES],
            metainfo: {},
            fontinfoExtra: {},
            libExtra: {},
            groupsExtra: {},
            kerningExtra: {},
          },
        ],
      },
    },
    projectSourceFormat: 'ufo',
    projectRoundTripFormat: 'ufo',
    projectGlyphsPackage: null,
  })
  for (const name of NAMES) {
    const record = await loadKumikoGlyphRecord(
      makeKumikoGlyphKey(projectId, name)
    )
    await saveKumikoGlyphRecord({ ...record!, syncDirty: 0 })
  }
  const setProjectDirty = async (syncDirty: 0 | 1, added?: string) => {
    const project = await loadKumikoProjectRecord(projectId)
    await saveKumikoProjectRecord({
      ...project!,
      syncDirty,
      glyphOrder: added ? [...project!.glyphOrder, added] : project!.glyphOrder,
    })
  }
  await setProjectDirty(0)

  const record = (name: string) =>
    loadKumikoGlyphRecord(makeKumikoGlyphKey(projectId, name))
  const widthOf = async (name: string) =>
    (await record(name))?.layers[UFO]?.metrics.width
  const setWidth = async (name: string, width: number) => {
    const current = (await record(name))!
    await saveKumikoGlyphRecord({
      ...current,
      syncDirty: 1,
      layers: {
        [UFO]: {
          ...current.layers[UFO]!,
          metrics: { width, lsb: 0, rsb: width },
        },
      },
    })
  }
  const addGlyph = async (name: string) => {
    const template = (await record('bbb1'))!
    await saveKumikoGlyphRecord({
      ...template,
      projectId,
      glyphId: name,
      name,
      syncDirty: 1,
      sourceData: undefined,
      layers: { [UFO]: { ...template.layers[UFO]!, sourceData: undefined } },
    })
    await setProjectDirty(1, name)
  }

  const report = () =>
    buildGitSyncReport({
      target: { projectId, repo: 'owner/repo', branch: 'main' },
      store,
    })
  const pull = async (
    resolutions?: Record<string, SyncConflictResolution>,
    fromStore = store
  ) =>
    applyGitRemoteChanges({
      projectId,
      remoteHeadSha: heads.get(UPSTREAM)!,
      resolutions,
      store: fromStore,
      report: {
        target: { owner: 'owner', repo: 'repo', ref: 'main' },
        remoteHeadSha: heads.get(UPSTREAM)!,
        remoteTreeTruncated: false,
        entries: [],
        conflicts: [],
        remoteChanges: [],
        localChanges: [],
        isUpToDate: false,
      },
    })
  const send = async () => {
    const result = await commitAndPushProject({
      projectId,
      pushRepo: 'contributor/repo',
      pushBranch: 'draft',
      baseRepo: 'owner/repo',
      baseBranch: 'main',
      message: 'Update',
      author,
      store,
    })
    await markGitCommitSynced({ projectId, ...result })
    heads.set('contributor/repo:draft', result.commitSha)
    return result.commitSha
  }
  const changedPaths = async (from: string, to: string) => {
    const [before, after] = await Promise.all([
      readTreeOids(worktree, from),
      readTreeOids(worktree, to),
    ])
    return [...new Set([...before.keys(), ...after.keys()])]
      .filter((path) => before.get(path) !== after.get(path))
      .sort()
  }
  const readText = async (commit: string, path: string) => {
    const { blob } = await git.readBlob({
      fs: worktree.fs,
      dir: worktree.dir,
      oid: commit,
      filepath: path,
    })
    return new TextDecoder().decode(blob)
  }
  return {
    addGlyph,
    base,
    changedPaths,
    commitUpstream,
    projectId,
    pull,
    readText,
    record,
    report,
    send,
    setWidth,
    store,
    widthOf,
    worktree,
  }
}

type Setup = Awaited<ReturnType<typeof setup>>

// Copies commits into a fresh repository, standing in for a new fetch.
const exportObjects = async (p: Setup, shas: string[]) => {
  const { fs, dir } = p.worktree
  const blobs = new Map<string, Uint8Array>()
  const commits = []
  for (const sha of shas) {
    const files = await readTreeOids(p.worktree, sha)
    for (const oid of files.values()) {
      blobs.set(oid, (await git.readBlob({ fs, dir, oid })).blob)
    }
    commits.push({
      files,
      commit: (await git.readCommit({ fs, dir, oid: sha })).commit,
    })
  }
  return { blobs, commits }
}

const importObjects = async (
  projectId: string,
  store: ReturnType<typeof createMemoryFileStore>,
  blobs: Map<string, Uint8Array>,
  commits: Awaited<ReturnType<typeof exportObjects>>['commits']
) => {
  const worktree = await openGitWorktree({ projectId, store })
  const { fs, dir } = worktree
  for (const blob of blobs.values()) {
    await git.writeBlob({ fs, dir, blob })
  }
  for (const { files, commit } of commits) {
    await writeTreeFrom(worktree, null, files)
    await git.writeCommit({ fs, dir, commit })
  }
}

const upstreamAddition = (name: string) => ({
  [`${UFO}/glyphs/${name}.glif`]: glif(name, 700),
  [`${UFO}/glyphs/contents.plist`]: listing([...NAMES, name]),
  [`${UFO}/lib.plist`]: lib([...NAMES, name]),
})

const GLYPH = `${UFO}/glyphs/aaa1.glif`

beforeEach(() => {
  heads.clear()
  pushBranch.mockReset()
  pushBranch.mockResolvedValue({ ok: true })
})

describe('several contributors on one font', () => {
  it('does not revert work merged since the import', async () => {
    const p = await setup('collab-stale')
    await p.commitUpstream({
      [GLYPH]: glif('aaa1', 900),
      ...upstreamAddition('ccc1'),
    })
    await p.setWidth('bbb1', 640)

    const sent = await p.send()

    expect(await p.changedPaths(p.base, sent)).toEqual([
      `${UFO}/glyphs/bbb1.glif`,
    ])
    const { commit } = await git.readCommit({
      fs: p.worktree.fs,
      dir: p.worktree.dir,
      oid: sent,
    })
    expect(commit.parent).toEqual([p.base])
  })

  it('settles after taking updates, keeping unsent work', async () => {
    const p = await setup('collab-pull')
    await p.commitUpstream({
      [GLYPH]: glif('aaa1', 900),
      ...upstreamAddition('ccc1'),
    })
    await p.addGlyph('aaa3')

    const before = await p.report()
    expect(before.conflicts).toEqual([])
    await p.pull()

    const after = await p.report()
    expect(after.isUpToDate).toBe(true)
    expect(await p.widthOf('aaa1')).toBe(900)
    expect(await p.widthOf('ccc1')).toBe(700)
    expect((await p.record('aaa3'))?.syncDirty).toBe(1)
  })

  it.each([
    ['keepLocal', 640, 1],
    ['takeRemote', 900, 0],
  ] as const)(
    'a conflict resolved with %s stays resolved',
    async (resolution, width, localChangeCount) => {
      const p = await setup(`collab-${resolution}`)
      await p.commitUpstream({ [GLYPH]: glif('aaa1', 900) })
      await p.setWidth('aaa1', 640)
      expect((await p.report()).conflicts).toHaveLength(1)

      await p.pull({ [GLYPH]: resolution })

      const after = await p.report()
      expect(after.conflicts).toEqual([])
      expect(after.localChanges).toHaveLength(localChangeCount)
      expect(await p.widthOf('aaa1')).toBe(width)
    }
  )

  it('keeps reporting a conflict nobody has decided yet', async () => {
    const p = await setup('collab-open')
    await p.commitUpstream({
      [GLYPH]: glif('aaa1', 900),
      [`${UFO}/glyphs/aaa5.glif`]: glif('aaa5', 901),
    })
    await p.setWidth('aaa1', 640)

    const result = await p.pull()

    expect(result.remainingConflicts).toBe(1)
    expect((await p.report()).conflicts.map((entry) => entry.path)).toEqual([
      GLYPH,
    ])
  })

  it('brings a sent draft up to date when both sides added a glyph', async () => {
    const p = await setup('collab-draft')
    await p.addGlyph('aaa3')
    const draft = await p.send()
    const upstream = await p.commitUpstream(upstreamAddition('ccc1'))

    const { commitSha } = await updateGitDraftFromUpstream({
      projectId: p.projectId,
      upstreamRepo: 'owner/repo',
      upstreamBranch: 'main',
      pushRepo: 'contributor/repo',
      pushBranch: 'draft',
      store: p.store,
    })

    const { commit } = await git.readCommit({
      fs: p.worktree.fs,
      dir: p.worktree.dir,
      oid: commitSha!,
    })
    expect(commit.parent).toEqual([draft, upstream])
    for (const path of [`${UFO}/lib.plist`, `${UFO}/glyphs/contents.plist`]) {
      const text = await p.readText(commitSha!, path)
      expect(text).toContain('aaa3')
      expect(text).toContain('ccc1')
    }
    expect((await p.report()).isUpToDate).toBe(true)
    expect(
      (await loadKumikoProjectRecord(p.projectId))?.sourceData?.ufo?.lastSync
        ?.ref
    ).toBe('draft')
  })

  it('does not create a draft just by updating', async () => {
    const p = await setup('collab-no-draft')
    await p.commitUpstream({ [GLYPH]: glif('aaa1', 900) })

    await updateGitDraftFromUpstream({
      projectId: p.projectId,
      upstreamRepo: 'owner/repo',
      upstreamBranch: 'main',
      pushRepo: 'contributor/repo',
      pushBranch: 'draft',
      store: p.store,
    })

    expect(pushBranch).not.toHaveBeenCalled()
    expect(await p.widthOf('aaa1')).toBe(900)
  })

  it('keeps the background layer of a pulled glyph', async () => {
    const p = await setup('collab-background')
    await p.commitUpstream({ [GLYPH]: glif('aaa1', 900) })
    await p.pull()

    const record = await p.record('aaa1')
    expect(Object.keys(record!.layers)).toEqual([UFO])
    expect(record!.layers[UFO]!.background?.metrics.width).toBe(100)

    await p.setWidth('aaa1', 910)
    const sent = await p.send()
    expect(await p.changedPaths(heads.get(UPSTREAM)!, sent)).toEqual([GLYPH])
  })

  it('takes a background change without touching unsent glyph edits', async () => {
    const p = await setup('collab-background-change')
    await p.commitUpstream({ [`${UFO}/bg/aaa1.glif`]: glif('aaa1', 120) })
    await p.setWidth('aaa1', 640)
    await p.pull()

    const record = await p.record('aaa1')
    expect(record!.layers[UFO]!.background?.metrics.width).toBe(120)
    expect(record!.layers[UFO]!.metrics.width).toBe(640)
    expect(record!.syncDirty).toBe(1)
  })

  it('removing only a background keeps the glyph', async () => {
    const p = await setup('collab-background-removed')
    await p.commitUpstream({
      [`${UFO}/bg/aaa1.glif`]: null,
      [`${UFO}/bg/contents.plist`]: listing([]),
    })
    await p.pull()

    const record = await p.record('aaa1')
    expect(record).toBeDefined()
    expect(record!.layers[UFO]!.background ?? null).toBeNull()
  })

  it('keeps sent work visible after the local repository is lost', async () => {
    const p = await setup('collab-evicted')
    await p.setWidth('bbb1', 640)
    await p.send()
    const upstream = await p.commitUpstream({ [GLYPH]: glif('aaa1', 900) })
    const store = createMemoryFileStore()
    const { blobs, commits } = await exportObjects(p, [p.base, upstream])
    await importObjects(p.projectId, store, blobs, commits)
    // The fork draft is gone as well, so only upstream can be compared.
    heads.delete('contributor/repo:draft')

    const report = () =>
      buildGitSyncReport({
        target: {
          projectId: p.projectId,
          repo: 'owner/repo',
          branch: 'main',
        },
        store,
      })
    const before = await report()
    const resolutions = Object.fromEntries(
      before.conflicts.map((entry) => [
        entry.path,
        entry.path.includes('bbb1')
          ? ('keepLocal' as const)
          : ('takeRemote' as const),
      ])
    )
    await p.pull(resolutions, store)

    const paths = (await report()).localChanges.map((entry) => entry.path)
    expect(paths).toContain(`${UFO}/glyphs/bbb1.glif`)
    expect(await p.widthOf('bbb1')).toBe(640)
  })

  it('leaves changes unsent when the push is rejected', async () => {
    const p = await setup('collab-rejected')
    await p.setWidth('bbb1', 640)
    pushBranch.mockRejectedValueOnce(new Error('rejected'))
    await expect(p.send()).rejects.toThrow('rejected')

    expect((await p.report()).localChanges.map((entry) => entry.path)).toEqual([
      `${UFO}/glyphs/bbb1.glif`,
    ])
  })

  it('notices when someone else moved the draft', async () => {
    const p = await setup('collab-moved-draft')
    await p.setWidth('bbb1', 640)
    const draft = await p.send()
    const upstream = heads.get(UPSTREAM)!
    const moved = await p.commitUpstream({ [GLYPH]: glif('aaa1', 900) }, [
      draft,
    ])
    heads.set('contributor/repo:draft', moved)
    heads.set(UPSTREAM, upstream)

    const report = await buildGitSyncReport({
      target: {
        projectId: p.projectId,
        repo: 'owner/repo',
        branch: 'main',
        draft: { repo: 'contributor/repo', branch: 'draft' },
      },
      store: p.store,
    })

    expect(report.comparedWith.branch).toBe('draft')
    expect(report.remoteChanges.map((entry) => entry.path)).toEqual([GLYPH])
  })
})
