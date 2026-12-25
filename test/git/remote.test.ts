import { describe, expect, it, vi } from 'vitest'
import git from 'isomorphic-git'
import { createGitFs } from '@/lib/git/gitFileSystem'
import {
  fetchRemoteBranch,
  gitProxyUrlFor,
  pushBranch,
  readBlobAtCommit,
  trackingRefFor,
} from '@/lib/git/remote'
import {
  RemoteBranchMissingError,
  RemoteRefusedError,
  RemoteUnreachableError,
} from '@/lib/git/remoteErrors'
import { createMemoryFileStore } from './memoryFileStore'

// the proxy url reads self.location so it works in a worker too
vi.stubGlobal('self', { location: { origin: 'https://kumiko.test' } })

const makeWorktree = async () => {
  const fs = createGitFs(createMemoryFileStore())
  const dir = '/repo'
  await git.init({ fs, dir, defaultBranch: 'main' })
  return { fs, dir }
}

const author = { name: 'Kumiko', email: 'kumiko@example.test' }

describe('git proxy url', () => {
  it('points at our own origin so the token stays server side', () => {
    expect(gitProxyUrlFor('owner/repo')).toBe(
      'https://kumiko.test/api/github/git/owner/repo'
    )
  })

  it('refuses a malformed repo', () => {
    expect(() => gitProxyUrlFor('owner')).toThrow('owner/repo')
  })
})

describe('tracking refs', () => {
  it('names the remote tracking ref for a branch', () => {
    expect(trackingRefFor('main')).toBe('refs/remotes/origin/main')
  })
})

describe('reading blobs at a commit', () => {
  it('returns the file content stored in that commit', async () => {
    const worktree = await makeWorktree()
    await worktree.fs.promises.writeFile('/repo/a.glif', '<glyph name="A"/>')
    await git.add({ fs: worktree.fs, dir: worktree.dir, filepath: 'a.glif' })
    const oid = await git.commit({
      fs: worktree.fs,
      dir: worktree.dir,
      message: 'add',
      author,
    })

    expect(await readBlobAtCommit({ worktree, oid, filepath: 'a.glif' })).toBe(
      '<glyph name="A"/>'
    )
  })

  it('returns null when the commit does not carry the path', async () => {
    const worktree = await makeWorktree()
    await worktree.fs.promises.writeFile('/repo/a.glif', 'a')
    await git.add({ fs: worktree.fs, dir: worktree.dir, filepath: 'a.glif' })
    const oid = await git.commit({
      fs: worktree.fs,
      dir: worktree.dir,
      message: 'add',
      author,
    })

    expect(
      await readBlobAtCommit({ worktree, oid, filepath: 'missing.glif' })
    ).toBeNull()
  })

  it('reads the older content from an earlier commit', async () => {
    const worktree = await makeWorktree()
    await worktree.fs.promises.writeFile('/repo/a.glif', 'first')
    await git.add({ fs: worktree.fs, dir: worktree.dir, filepath: 'a.glif' })
    const base = await git.commit({
      fs: worktree.fs,
      dir: worktree.dir,
      message: 'first',
      author,
    })
    await worktree.fs.promises.writeFile('/repo/a.glif', 'second')
    await git.add({ fs: worktree.fs, dir: worktree.dir, filepath: 'a.glif' })
    const head = await git.commit({
      fs: worktree.fs,
      dir: worktree.dir,
      message: 'second',
      author,
    })

    expect(
      await readBlobAtCommit({ worktree, oid: base, filepath: 'a.glif' })
    ).toBe('first')
    expect(
      await readBlobAtCommit({ worktree, oid: head, filepath: 'a.glif' })
    ).toBe('second')
  })
})

describe('remote auth failures', () => {
  it('reports what the remote said instead of a bare status code', async () => {
    const worktree = await makeWorktree()
    const originalFetch = globalThis.fetch
    globalThis.fetch = vi.fn(
      async () => new Response('invalid credentials', { status: 401 })
    ) as typeof globalThis.fetch

    try {
      await expect(
        fetchRemoteBranch({ worktree, repo: 'owner/repo', branch: 'main' })
      ).rejects.toThrow(/401.*invalid credentials/)
    } finally {
      globalThis.fetch = originalFetch
    }

    // the refspec git.fetch needs to write tracking refs
    expect(
      await git.getConfig({
        fs: worktree.fs,
        dir: worktree.dir,
        path: 'remote.origin.fetch',
      })
    ).toBe('+refs/heads/*:refs/remotes/origin/*')
  })
})

describe('pushing a new branch', () => {
  const pktLine = (text: string) =>
    (text.length + 4).toString(16).padStart(4, '0') + text
  // How many objects the pack carries once `main` is at the given commit.
  const countPushed = async (
    sharedBranch: string | undefined,
    pickMain: (base: string) => string
  ) => {
    const worktree = await makeWorktree()
    const { fs, dir } = worktree
    const paths = Array.from({ length: 20 }, (_, index) => `${index}.glif`)
    for (const path of paths) {
      await fs.promises.writeFile(`${dir}/${path}`, path)
    }
    await git.add({ fs, dir, filepath: paths })
    const base = await git.commit({ fs, dir, message: 'base', author })
    await fs.promises.writeFile(`${dir}/0.glif`, 'changed')
    await git.add({ fs, dir, filepath: '0.glif' })
    await git.commit({
      fs,
      dir,
      message: 'edit',
      author,
      ref: 'refs/kumiko/p',
      parent: [base],
    })

    let count = 0
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      if (init.method !== 'POST') {
        return new Response(
          `${pktLine('# service=git-receive-pack\n')}0000${pktLine(`${pickMain(base)} refs/heads/main\0report-status\n`)}0000`
        )
      }
      const body = new Uint8Array(
        await new Response(init.body as BodyInit).arrayBuffer()
      )
      const start = new TextDecoder('latin1').decode(body).indexOf('PACK')
      count = new DataView(body.buffer, start + 8, 4).getUint32(0)
      const report = `${pktLine('unpack ok\n')}${pktLine('ok refs/heads/draft\n')}0000`
      return new Response(`${pktLine(`\u0001${report}`)}0000`)
    })
    await pushBranch({
      worktree,
      repo: 'owner/repo',
      localRef: 'refs/kumiko/p',
      remoteRef: 'refs/heads/draft',
      sharedBranch,
    })
    vi.unstubAllGlobals()
    vi.stubGlobal('self', { location: { origin: 'https://kumiko.test' } })
    return count
  }

  it('uploads only what the remote lacks', async () => {
    // One commit, one tree, one file.
    expect(await countPushed('main', (base) => base)).toBe(3)
  })

  it('still sends everything when the shared branch is unknown here', async () => {
    // Both commits, both trees, and both versions of the edited file.
    expect(await countPushed('main', () => 'a'.repeat(40))).toBe(25)
  })
})

const fetchMain = async () =>
  fetchRemoteBranch({
    worktree: await makeWorktree(),
    repo: 'owner/repo',
    branch: 'main',
  })

describe('a branch that cannot be fetched', () => {
  const pktLine = (text: string) =>
    `${(text.length + 4).toString(16).padStart(4, '0')}${text}`
  const list = (refs: string) =>
    new Response(`${pktLine('# service=git-upload-pack\n')}0000${refs}0000`, {
      headers: {
        'content-type': 'application/x-git-upload-pack-advertisement',
      },
    })
  const other = pktLine(`${'a'.repeat(40)} refs/heads/other\0side-band-64k\n`)

  it.each<[string, () => Response, new (...input: never[]) => Error]>([
    ['is not in the list', () => list(other), RemoteBranchMissingError],
    [
      'is in a deleted repository',
      () => new Response('', { status: 404 }),
      RemoteBranchMissingError,
    ],
    ['is refused', () => new Response('', { status: 403 }), RemoteRefusedError],
    [
      'meets a broken server',
      () => new Response('', { status: 502 }),
      git.Errors.HttpError,
    ],
  ])('says so when it %s', async (_, answer, expected) => {
    vi.stubGlobal('fetch', () => Promise.resolve(answer()))
    await expect(fetchMain()).rejects.toBeInstanceOf(expected)
  })
})

describe('a connection that is lost', () => {
  it.each([
    ['before', () => Promise.reject(new TypeError('Failed to fetch'))],
    [
      'during',
      () =>
        Promise.resolve(
          new Response(
            new ReadableStream({
              pull: (controller) => controller.error(new TypeError('network')),
            }),
            {
              headers: {
                'content-type': 'application/x-git-upload-pack-advertisement',
              },
            }
          )
        ),
    ],
  ])('is told apart %s a download', async (_, answer) => {
    vi.stubGlobal('fetch', answer)
    await expect(fetchMain()).rejects.toBeInstanceOf(RemoteUnreachableError)
  })
})
