import 'fake-indexeddb/auto'

import { beforeEach, describe, expect, it, vi } from 'vitest'
import git from 'isomorphic-git'
import { openGitWorktree } from '@/lib/git/worktree'
import { readTreeOids, writeTreeFrom } from '@/lib/git/commitTree'
import {
  buildGitSyncReport,
  updateGitDraftFromUpstream,
} from '@/lib/git/gitSync'
import { loadKumikoProjectRecord } from '@/lib/project/kumikoProjectPersistence'
import {
  UFO,
  UPSTREAM,
  NAMES,
  glif,
  lib,
  listing,
  setup,
} from './collaborationHarness'
import { heads, pushBranch, resetRemote } from './fakeRemote'
import { createMemoryFileStore } from './memoryFileStore'

vi.stubGlobal('self', { location: { origin: 'https://kumiko.test' } })
vi.mock('@/lib/git/remote', async (importOriginal) => {
  const { fetchRemoteBranch, pushBranch } = await import('./fakeRemote')
  return {
    ...(await importOriginal<typeof import('@/lib/git/remote')>()),
    fetchRemoteBranch,
    pushBranch,
  }
})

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

beforeEach(resetRemote)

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
