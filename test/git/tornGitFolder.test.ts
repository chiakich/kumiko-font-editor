import 'fake-indexeddb/auto'
import git from 'isomorphic-git'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { hasCommit, readTreeOids } from '@/lib/git/commitTree'
import {
  hasOpenPull,
  resolveContentHead,
  suspendContentHead,
} from '@/lib/git/contentHead'
import type { FileStore } from '@/lib/git/fileStore'
import { withRepairedGitFolder } from '@/lib/git/gitFolder'
import {
  applyGitRemoteChanges,
  buildGitSyncReport,
  commitAndPushProject,
  markGitCommitSynced,
  switchGitProjectBranch,
  updateGitDraftFromUpstream,
} from '@/lib/git/gitSync'
import {
  RemoteBranchMissingError,
  RemoteRefusedError,
  RemoteUnreachableError,
} from '@/lib/git/remoteErrors'
import { openGitWorktree, type GitWorktree } from '@/lib/git/worktree'
import type { SyncConflictResolution } from '@/lib/github/sync/types'
import { loadKumikoProjectRecord } from '@/lib/project/kumikoProjectPersistence'
import { heads, resetRemote } from './fakeRemote'
import { createMemoryFileStore } from './memoryFileStore'
import { glif, setup } from './multiMasterHarness'

const MAIN = 'owner/repo:main'
const DRAFT = 'contributor/repo:draft'
const github = vi.hoisted(() => ({
  worktree: null as unknown,
  error: null as Error | null,
  // Only for this `owner/repo:branch`, if given.
  failing: null as string | null,
}))
const remoteWorktree = () => github.worktree as GitWorktree

// Unlike `fakeRemote`, this one keeps its objects apart from the project's.
vi.mock('@/lib/git/remote', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/git/remote')>()
  return {
    ...actual,
    fetchRemoteBranch: async (input: {
      worktree: GitWorktree
      repo: string
      branch: string
    }) => {
      const key = `${input.repo}:${input.branch}`
      if (github.error && (github.failing ?? key) === key) throw github.error
      const { fs, dir } = input.worktree
      const sha = heads.get(key)
      if (!sha) throw new RemoteBranchMissingError(input.repo, input.branch)
      const held = new Set<string>()
      const refs = await git.listBranches({ fs, dir, remote: 'origin' })
      for (const ref of ['HEAD', ...refs.map((name) => `origin/${name}`)]) {
        const tip = await git.resolveRef({ fs, dir, ref }).catch(() => '')
        const isHere = await git.readCommit({ fs, dir, oid: tip }).then(
          () => true,
          () => false
        )
        if (!isHere) continue
        const reached = await listObjects(remoteWorktree(), tip).catch(() => [])
        reached.forEach((oid) => held.add(oid))
      }
      await git.writeRef({
        fs,
        dir,
        ref: actual.trackingRefFor(input.branch),
        value: sha,
        force: true,
      })
      const missing = (await listObjects(remoteWorktree(), sha)).filter(
        (oid) => !held.has(oid)
      )
      if (missing.length > 0) {
        const { filename, packfile } = await git.packObjects({
          ...remoteWorktree(),
          oids: missing,
        })
        const path = `.git/objects/pack/${filename}`
        await fs.promises.writeFile(`${dir}/${path}`, packfile!)
        await git.indexPack({ fs, dir, filepath: path })
      }
      return { remoteHeadSha: sha, mergeBaseSha: null, localHeadSha: null }
    },
    pushBranch: async (input: {
      worktree: GitWorktree
      repo: string
      localRef: string
      remoteRef: string
    }) => {
      if (github.error) throw github.error
      const sha = await git.resolveRef({
        ...input.worktree,
        ref: input.localRef,
      })
      const key = `${input.repo}:${input.remoteRef.replace('refs/heads/', '')}`
      const oids = await listObjects(input.worktree, sha)
      const tip = heads.get(key)
      if (tip && !(await hasCommit(input.worktree, tip))) {
        throw new git.Errors.NotFoundError(tip)
      }
      if (tip && !oids.includes(tip)) {
        throw new git.Errors.PushRejectedError('not-fast-forward')
      }
      for (const oid of oids) {
        const { object, type } = await git.readObject({
          ...input.worktree,
          oid,
          format: 'content',
        })
        await git.writeObject({
          ...remoteWorktree(),
          object: object as Uint8Array,
          type: type as 'blob',
          format: 'content',
        })
      }
      heads.set(key, sha)
      return { ok: true }
    },
  }
})

const listObjects = async (worktree: GitWorktree, tip: string) => {
  const oids = new Set<string>()
  const addTree = async (oid: string) => {
    if (oids.has(oid)) return
    oids.add(oid)
    const { tree } = await git.readTree({ ...worktree, oid })
    for (const entry of tree) {
      if (entry.type === 'tree') await addTree(entry.oid)
      else oids.add(entry.oid)
    }
  }
  const commits = [tip]
  for (const oid of commits) {
    if (oids.has(oid)) continue
    oids.add(oid)
    const { commit } = await git.readCommit({ ...worktree, oid })
    commits.push(...commit.parent)
    await addTree(commit.tree)
  }
  return [...oids]
}

type Tear = (data: Uint8Array) => Uint8Array
const empty: Tear = () => new Uint8Array()
const cut: Tear = (data) => data.slice(0, data.byteLength >> 1)

const createStore = () => {
  const inner = createMemoryFileStore()
  let left = Number.POSITIVE_INFINITY
  let tear = empty
  const writes: string[] = []
  const listed: string[] = []
  const write: FileStore['writeFile'] = async (path, data) => {
    if (left <= 0) throw new Error('closed')
    left -= 1
    writes.push(path)
    await inner.writeFile(path, left === 0 ? tear(data) : data)
    if (left === 0) throw new Error('closed')
  }
  return {
    ...inner,
    writeFile: write,
    writes,
    listDir: (path: string) => {
      listed.push(path)
      return inner.listDir(path)
    },
    // Only a repair looks into the folders of the objects.
    isSearched: () => listed.some((path) => /objects\/[0-9a-f]{2}$/.test(path)),
    closeAtWrite: (count: number, how: Tear) => {
      left = count
      tear = how
    },
    isClosed: () => left <= 0,
    reopen: () => {
      left = Number.POSITIVE_INFINITY
    },
    damage: async (path: string, how: Tear) =>
      inner.writeFile(path, how((await inner.readFile(path))!)),
  }
}

let count = 0
const prepare = async () => {
  resetRemote()
  github.error = null
  count += 1
  const projectId = `torn-${count}`
  const p = await setup(projectId, {})
  github.worktree = p.worktree
  const store = createStore()
  const folder = `kumiko/projects/${projectId}/worktree/.git`
  const input = { projectId, store }
  const report = () =>
    withRepairedGitFolder(input, () =>
      buildGitSyncReport({
        target: { projectId, repo: 'owner/repo', branch: 'main' },
        store,
      })
    )
  const send = async () => {
    const result = await withRepairedGitFolder(input, () =>
      commitAndPushProject({
        projectId,
        pushRepo: 'contributor/repo',
        pushBranch: 'draft',
        baseRepo: 'owner/repo',
        baseBranch: 'main',
        message: 'Update',
        author: { name: 'A', email: 'a@example.test' },
        store,
      })
    )
    await markGitCommitSynced({ projectId, ...result })
    return result.commitSha
  }
  const pull = async (resolution?: SyncConflictResolution) => {
    const { remoteHeadSha, conflicts } = await report()
    return withRepairedGitFolder(input, () =>
      applyGitRemoteChanges({
        projectId,
        remoteHeadSha,
        store,
        resolutions: Object.fromEntries(
          resolution ? conflicts.map(({ path }) => [path, resolution]) : []
        ),
        report: {
          target: { owner: 'owner', repo: 'repo', ref: 'main' },
          remoteHeadSha,
          remoteTreeTruncated: false,
          entries: [],
          conflicts: [],
          remoteChanges: [],
          localChanges: [],
          isUpToDate: false,
        },
      })
    )
  }
  const publish = async (name: string, width: number) => {
    heads.set(
      MAIN,
      await p.commit(
        { [`Light.ufo/glyphs/${name}.glif`]: glif(name, width) },
        heads.get(MAIN)!
      )
    )
  }
  const widths = async (key = DRAFT) => {
    const files = await p.filesAt(heads.get(key)!)
    return Object.fromEntries(
      ['A', 'B', 'C'].map((name) => [
        name,
        Number(
          /width="(\d+)"/.exec(files[`Light.ufo/glyphs/${name}.glif`])![1]
        ),
      ])
    )
  }
  const open = () => openGitWorktree(input)
  const list = async (path: string) =>
    (await store.listDir(`${folder}/${path}`)) ?? []
  const listFiles = async (path = ''): Promise<string[]> =>
    (
      await Promise.all(
        (await list(path)).map(({ name, kind }) =>
          kind === 'directory'
            ? listFiles(`${path}${name}/`)
            : [`${path}${name}`]
        )
      )
    ).flat()
  return {
    p,
    projectId,
    input,
    store,
    folder,
    report,
    send,
    pull,
    publish,
    widths,
    open,
    listFiles,
  }
}
type Project = Awaited<ReturnType<typeof prepare>>

beforeEach(() => {
  github.error = null
  github.failing = null
})

describe('a tab that is closed while it writes', () => {
  // Sends one glyph, and takes in one, from a folder with nothing in it.
  const work = async (t: Project) => {
    await t.pull()
    await t.send()
  }
  const check = async (t: Project) => {
    await t.publish('C', 777)
    await t.p.setWidth('B', 'Light', 333)
    expect((await t.pull()).remainingConflicts).toBe(0)
    await t.send()
    expect(await t.widths()).toEqual({ A: 111, B: 333, C: 777 })
    expect(await t.report()).toMatchObject({ unsentGlyphIds: [] })
  }
  const start = async () => {
    const t = await prepare()
    await t.p.setWidth('A', 'Light', 111)
    await t.publish('C', 700)
    return t
  }

  const kindOf = (path: string) =>
    path
      .replace(/^.*\/\.git\//, '')
      .replace(/[0-9a-f]{2}\/[0-9a-f]{38}|[0-9a-f]{40}/, '*')
  const kinds = [
    'config',
    'HEAD',
    'refs/remotes/origin/main',
    'objects/pack/pack-*.pack',
    'objects/pack/pack-*.idx',
    'objects/*',
    'refs/kumiko/pulling',
    'refs/kumiko/pending/draft',
    'refs/heads/main',
    'refs/heads/draft',
    'refs/kumiko/content',
  ]

  const lastWriteOf = new Map<string, number>()

  beforeAll(async () => {
    const whole = await start()
    await work(whole)
    whole.store.writes.forEach((path, index) =>
      lastWriteOf.set(kindOf(path), index + 1)
    )
  })

  it('knows every kind of file that is written', () => {
    expect([...lastWriteOf.keys()].sort()).toEqual([...kinds].sort())
  })

  it.each(
    kinds.flatMap(
      (kind): Array<[string, string, Tear]> => [
        [kind, 'empty', empty],
        [kind, 'cut off', cut],
      ]
    )
  )('leaves nothing to notice when %s is %s', async (kind, _, how) => {
    const t = await start()
    t.store.closeAtWrite(lastWriteOf.get(kind)!, how)
    await work(t).catch(() => undefined)
    expect(t.store.isClosed()).toBe(true)
    t.store.reopen()
    await work(t)
    await check(t)
  })
})

// HEAD is a merge that nobody else has: A was sent, C was taken in after that.
// B is edited and not sent.
const prepareMerge = async () => {
  const t = await prepare()
  await t.p.setWidth('A', 'Light', 111)
  await t.send()
  await t.publish('C', 700)
  await t.pull()
  await t.p.setWidth('B', 'Light', 333)
  const worktree = await t.open()
  const merge = await git.resolveRef({ ...worktree, ref: 'HEAD' })
  expect(
    (await git.readCommit({ ...worktree, oid: merge })).commit.parent
  ).toHaveLength(2)
  expect([...heads.values()]).not.toContain(merge)
  return { ...t, merge }
}
type Merge = Awaited<ReturnType<typeof prepareMerge>>

const isInDraft = async (sha: string) =>
  (await listObjects(remoteWorktree(), heads.get(DRAFT)!)).includes(sha)

const carryOn = async (t: Merge) => {
  expect(await t.report()).toMatchObject({
    conflicts: [],
    unsentGlyphIds: ['B'],
  })
  await t.send()
  expect(await t.widths()).toEqual({ A: 111, B: 333, C: 700 })
  expect(await t.report()).toMatchObject({ unsentGlyphIds: [] })
}

describe('a damaged folder', () => {
  const findFile = async (t: Merge, pattern: RegExp) =>
    (await t.listFiles()).filter((path) => pattern.test(path)).at(-1)!
  // As an index that a fetch wrote for objects that are also held elsewhere.
  const addPack = async (t: Merge) => {
    const worktree = await t.open()
    const { filename } = await git.packObjects({
      ...worktree,
      oids: [t.merge],
      write: true,
    })
    await git.indexPack({
      ...worktree,
      filepath: `.git/objects/pack/${filename}`,
    })
    return filename.replace('.pack', '')
  }

  it.each<[string, RegExp, Tear]>([
    ['HEAD that is empty', /^HEAD$/, empty],
    ['HEAD that is cut off', /^HEAD$/, cut],
    ['branch that is empty', /^refs\/heads\//, empty],
    ['branch that is cut off', /^refs\/heads\//, cut],
    ['config that is empty', /^config$/, empty],
    ['tracking branch that is empty', /^refs\/remotes\//, empty],
  ])('keeps a merge that was not sent, with a %s', async (_, pattern, how) => {
    const t = await prepareMerge()
    await t.store.damage(`${t.folder}/${await findFile(t, pattern)}`, how)
    await carryOn(t)
    expect(await isInDraft(t.merge)).toBe(true)
  })

  it.each<[string, string, Tear]>([
    ['an index that is empty', 'idx', empty],
    ['an index that is cut off', 'idx', cut],
    ['a pack that is empty', 'pack', empty],
    ['a pack that is cut off', 'pack', cut],
  ])('keeps a merge that was not sent, with %s', async (_, extension, how) => {
    const t = await prepareMerge()
    const name = await addPack(t)
    await t.store.damage(`${t.folder}/objects/pack/${name}.${extension}`, how)
    await carryOn(t)
    expect(await isInDraft(t.merge)).toBe(true)
  })

  it('keeps a merge that was not sent, with an empty git index', async () => {
    const t = await prepareMerge()
    await t.store.writeFile(`${t.folder}/index`, new Uint8Array())
    await carryOn(t)
    expect(await isInDraft(t.merge)).toBe(true)
  })

  it.each<[string, Tear]>([
    ['empty', empty],
    ['cut off', cut],
  ])('starts over when HEAD holds files that are %s', async (_, how) => {
    const t = await prepareMerge()
    const oids = await readTreeOids(await t.open(), t.merge)
    for (const path of ['Light.ufo/glyphs/A.glif', 'Bold.ufo/glyphs/D.glif']) {
      const oid = oids.get(path)!
      const loose = `${t.folder}/objects/${oid.slice(0, 2)}/${oid.slice(2)}`
      if (await t.store.readFile(loose)) await t.store.damage(loose, how)
    }
    await carryOn(t)
  })

  it.each<[string, Tear]>([
    ['empty', empty],
    ['cut off', cut],
  ])('starts over when an older commit is %s', async (_, how) => {
    const t = await prepare()
    await t.p.setWidth('A', 'Light', 111)
    const older = await t.send()
    await t.p.setWidth('B', 'Light', 222)
    await t.send()
    await t.publish('C', 700)
    const loose = `objects/${older.slice(0, 2)}/${older.slice(2)}`
    await t.store.damage(`${t.folder}/${loose}`, how)
    expect((await t.pull()).remainingConflicts).toBe(0)
    await t.send()
    expect(await t.widths()).toEqual({ A: 111, B: 222, C: 700 })
  })

  it.each(['objects/pack', 'objects'])(
    'starts over when %s is gone',
    async (path) => {
      const t = await prepareMerge()
      await t.store.removeDir(`${t.folder}/${path}`, { recursive: true })
      await carryOn(t)
    }
  )

  it('takes nothing for granted after it started over', async () => {
    const t = await prepareMerge()
    await t.store.removeDir(`${t.folder}/objects`, { recursive: true })
    await t.report()
    const worktree = await t.open()
    const head = await resolveContentHead({
      worktree,
      project: await loadKumikoProjectRecord(t.projectId),
      canFetch: true,
    })
    expect(head).toEqual({ sha: heads.get(DRAFT), isTrusted: false })
    expect(await git.currentBranch({ ...worktree })).toBe('draft')
  })

  it('starts over from the import when the draft is gone', async () => {
    const t = await prepareMerge()
    heads.set(MAIN, heads.get(DRAFT)!)
    await t.publish('C', 700)
    heads.delete(DRAFT)
    await t.store.removeDir(`${t.folder}/objects`, { recursive: true })
    expect((await t.report()).conflicts).toEqual([])
    await carryOn(t)
  })

  it('keeps a conflict that is still open', async () => {
    const t = await prepare()
    await t.p.setWidth('A', 'Light', 111)
    await t.publish('A', 900)
    expect((await t.pull()).remainingConflicts).toBeGreaterThan(0)
    expect(await hasOpenPull(await t.open())).toBe(true)
    await t.store.removeDir(`${t.folder}/objects`, { recursive: true })

    expect((await t.report()).conflicts).toHaveLength(1)
    expect(await hasOpenPull(await t.open())).toBe(true)
    expect((await t.pull('keepLocal')).remainingConflicts).toBe(0)
    await t.send()
    expect(await t.widths()).toMatchObject({ A: 111 })
  })
})

describe('the marker of what the project holds', () => {
  const marker = 'refs/kumiko/content'
  const headOf = async (t: Project) =>
    resolveContentHead({
      worktree: await t.open(),
      project: await loadKumikoProjectRecord(t.projectId),
      canFetch: true,
    })

  it.each<[string, Tear]>([
    ['empty', empty],
    ['cut off', cut],
  ])('says HEAD when it is %s', async (_, how) => {
    const t = await prepareMerge()
    await t.store.damage(`${t.folder}/${marker}`, how)
    expect(await headOf(t)).toEqual({ sha: t.merge, isTrusted: true })

    // Nobody here touched C, so what upstream took back stays taken back.
    await t.publish('C', 500)
    expect(await t.report()).toMatchObject({
      conflicts: [],
      unsentGlyphIds: ['B'],
      remoteChanges: [{ path: 'Light.ufo/glyphs/C.glif' }],
    })
    await t.pull()
    await t.send()
    expect(await t.widths()).toEqual({ A: 111, B: 333, C: 500 })
  })

  it('vouches for nothing while records are replaced', async () => {
    const t = await prepareMerge()
    await t.store.damage(`${t.folder}/${marker}`, empty)
    await suspendContentHead(await t.open(), t.merge)
    expect(await headOf(t)).toEqual({ sha: t.merge, isTrusted: false })
  })

  it('leaves a HEAD without one to the import', async () => {
    const t = await prepareMerge()
    await t.store.deleteFile(`${t.folder}/${marker}`)
    const project = await loadKumikoProjectRecord(t.projectId)
    expect(await headOf(t)).toEqual({
      sha: project!.githubSource!.commitSha,
      isTrusted: false,
    })
  })

  it.each(['HEAD', marker])(
    'is not guessed when %s is locked',
    async (path) => {
      const t = await prepareMerge()
      const worktree = await t.open()
      const readFile = async (file: string, encoding?: string) => {
        if (file.endsWith(`.git/${path}`)) throw new Error('locked')
        return worktree.fs.promises.readFile(file, encoding)
      }
      await expect(
        resolveContentHead({
          worktree: {
            ...worktree,
            fs: { promises: { ...worktree.fs.promises, readFile } },
          },
          project: await loadKumikoProjectRecord(t.projectId),
          canFetch: true,
        })
      ).rejects.toThrow('locked')
    }
  )
})

describe('trying again', () => {
  const readAll = async (t: Project) =>
    Promise.all(
      (await t.listFiles()).map(async (path) => [
        path,
        await t.store.readFile(`${t.folder}/${path}`),
      ])
    )
  const fail = (error: Error) => vi.fn(() => Promise.reject(error))

  it('happens once, and only for damage', async () => {
    const t = await prepareMerge()
    const before = await readAll(t)
    const healthy = fail(new Error('conflict'))
    await expect(withRepairedGitFolder(t.input, healthy)).rejects.toThrow(
      'conflict'
    )
    expect(healthy).toHaveBeenCalledTimes(1)
    expect(await readAll(t)).toEqual(before)

    await t.store.removeDir(`${t.folder}/objects`, { recursive: true })
    const damaged = fail(new Error('conflict'))
    await expect(withRepairedGitFolder(t.input, damaged)).rejects.toThrow(
      'conflict'
    )
    expect(damaged).toHaveBeenCalledTimes(2)
  })

  it('removes nothing that merely cannot be read right now', async () => {
    const t = await prepareMerge()
    const before = await readAll(t)
    const store = {
      ...t.store,
      readFile: async (path: string) => {
        if (/objects\/[0-9a-f]{2}\//.test(path)) throw new Error('locked')
        return t.store.readFile(path)
      },
    }
    const run = fail(new Error('locked'))
    await expect(
      withRepairedGitFolder({ ...t.input, store }, run)
    ).rejects.toThrow('locked')
    expect(run).toHaveBeenCalledTimes(1)
    expect(await readAll(t)).toEqual(before)
  })

  it.each(['readFile', 'listDir', 'statPath'] as const)(
    'removes nothing when a single %s fails',
    async (name) => {
      const t = await prepareMerge()
      const before = await readAll(t)
      let calls = 0
      let failing = 0
      const store = {
        ...t.store,
        [name]: async (path: string) => {
          calls += 1
          if (calls === failing) throw new Error('locked')
          return t.store[name](path)
        },
      }
      const run = fail(new Error('bug'))
      const attempt = async () => {
        calls = 0
        await expect(
          withRepairedGitFolder({ ...t.input, store }, run)
        ).rejects.toThrow('bug')
        return calls
      }
      const total = await attempt()
      expect(total).toBeGreaterThan(name === 'statPath' ? 0 : 10)
      for (failing = 1; failing <= total; failing += 1) await attempt()
      expect(run).toHaveBeenCalledTimes(total + 1)
      expect(await readAll(t)).toEqual(before)
    }
  )

  it.each([
    ['offline', new RemoteUnreachableError(null)],
    ['logged out', new RemoteRefusedError('401')],
    ['refused by the server', new git.Errors.HttpError(502, 'Bad', '')],
  ])('leaves the folder alone while %s', async (_, error) => {
    const t = await prepareMerge()
    const [object] = (await t.listFiles('objects/')).slice(-1)
    await t.store.damage(`${t.folder}/${object}`, cut)
    const before = await readAll(t)
    github.error = error
    await expect(t.report()).rejects.toBe(error)
    expect(await readAll(t)).toEqual(before)

    github.error = null
    await carryOn(t)
  })

  it.each([
    ['is refused', new RemoteRefusedError('403')],
    ['fails', new git.Errors.HttpError(502, 'Bad', '')],
  ])('waits for a draft that %s after it started over', async (_, error) => {
    const t = await prepareMerge()
    await t.store.removeDir(`${t.folder}/objects`, { recursive: true })
    github.error = error
    github.failing = DRAFT
    await expect(t.report()).rejects.toBe(error)
    github.error = null
    await carryOn(t)
  })

  it('does not look for damage when there is something to do first', async () => {
    const t = await prepareMerge()
    const moved = await t.p.commit(
      { 'Light.ufo/glyphs/D.glif': glif('D', 850) },
      heads.get(DRAFT)!
    )
    heads.set(DRAFT, moved)
    await expect(t.send()).rejects.toThrow('請先套用遠端更新')
    await expect(
      withRepairedGitFolder(t.input, () =>
        switchGitProjectBranch({
          target: {
            projectId: t.projectId,
            repo: 'owner/repo',
            branch: 'main',
          },
          store: t.store,
        })
      )
    ).rejects.toThrow('再切換版本')
    await t.publish('B', 900)
    await expect(
      withRepairedGitFolder(t.input, () =>
        updateGitDraftFromUpstream({
          projectId: t.projectId,
          upstreamRepo: 'owner/repo',
          upstreamBranch: 'main',
          pushRepo: 'contributor/repo',
          pushBranch: 'draft',
          store: t.store,
        })
      )
    ).rejects.toThrow('有衝突')
    expect(t.store.isSearched()).toBe(false)

    await expect(
      withRepairedGitFolder(t.input, fail(new Error('bug')))
    ).rejects.toThrow('bug')
    expect(t.store.isSearched()).toBe(true)
  })

  it('says so when a lost folder cannot be fetched again', async () => {
    const t = await prepareMerge()
    await t.store.removeDir(`${t.folder}/objects`, { recursive: true })
    github.error = new RemoteUnreachableError(null)
    await expect(t.send()).rejects.toBe(github.error)
    github.error = null
    await carryOn(t)
  })
})
