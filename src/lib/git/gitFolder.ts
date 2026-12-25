import '@/lib/git/nodeGlobals'
import git from 'isomorphic-git'
import { hasCommit, readTreeOids } from '@/lib/git/commitTree'
import {
  readRef,
  resolveHeadSha,
  suspendContentHead,
  UNKNOWN_SHA,
} from '@/lib/git/contentHead'
import { orMissing } from '@/lib/git/gitFileSystem'
import { createOpfsFileStore } from '@/lib/git/opfsFileStore'
import {
  RemoteRefusedError,
  RemoteUnreachableError,
} from '@/lib/git/remoteErrors'
import { openGitWorktree, type GitWorktree } from '@/lib/git/worktree'
import type { FileStore } from '@/lib/git/fileStore'

interface GitFolderInput {
  projectId: string
  store?: FileStore
}

const listNames = async ({ fs, dir }: GitWorktree, path: string) =>
  fs.promises.readdir(`${dir}/.git/${path}`).catch(() => [] as string[])

const IDX_MAGIC = 0xff744f63
const IDX_HEAD_SIZE = 8 + 256 * 4

const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')

// The objects of a pack, or null where the pack or its index is cut off.
const readPackedOids = async (
  { fs, dir }: GitWorktree,
  name: string
): Promise<string[] | null> => {
  const path = `${dir}/.git/objects/pack/${name}`
  const read = async (extension: string) =>
    ((await fs.promises.readFile(`${path}.${extension}`).catch(orMissing)) ??
      new Uint8Array()) as Uint8Array
  const idx = await read('idx')
  if (idx.byteLength < IDX_HEAD_SIZE + 40) return null
  const view = new DataView(idx.buffer, idx.byteOffset, idx.byteLength)
  const count = view.getUint32(IDX_HEAD_SIZE - 4)
  if (
    view.getUint32(0) !== IDX_MAGIC ||
    idx.byteLength < IDX_HEAD_SIZE + count * 28 + 40
  ) {
    return null
  }
  // Both end with the checksum of the pack.
  const pack = await read('pack')
  if (toHex(pack.slice(-20)) !== toHex(idx.slice(-40, -20))) return null
  return Array.from({ length: count }, (_, index) => {
    const start = IDX_HEAD_SIZE + index * 20
    return toHex(idx.subarray(start, start + 20))
  })
}

const isWhole = async (
  worktree: GitWorktree,
  sha: string,
  known: ReadonlySet<string>
) => {
  try {
    const oids = await readTreeOids(worktree, sha)
    return [...oids.values()].every((oid) => known.has(oid))
  } catch {
    return false
  }
}

// Everything but the marks of what was going on. What the project holds now
// has to be compared in full, with the version that was sent last.
const startOver = async (
  worktree: GitWorktree,
  store: FileStore
): Promise<void> => {
  await suspendContentHead(worktree, UNKNOWN_SHA)
  for (const path of [
    'refs/kumiko/content',
    'refs/kumiko/superseded',
    'refs/heads',
    'refs/remotes',
    'packed-refs',
    'shallow',
    'index',
    'objects',
  ]) {
    const fullPath = `${worktree.dir}/.git/${path}`
    if (!(await store.removeDir(fullPath, { recursive: true }))) {
      await store.deleteFile(fullPath)
    }
  }
}

// Removes what cannot be read. True if there is reason to try again.
const repairGitFolder = async ({ projectId, store: given }: GitFolderInput) => {
  const store =
    given ?? createOpfsFileStore(await navigator.storage.getDirectory())
  const worktree = await openGitWorktree({ projectId, store })
  const { fs, dir } = worktree
  const known = new Set<string>()
  let isDamaged = false

  for (const file of await listNames(worktree, 'objects/pack')) {
    if (!file.endsWith('.idx')) continue
    const name = file.slice(0, -'.idx'.length)
    const oids = await readPackedOids(worktree, name)
    oids?.forEach((oid) => known.add(oid))
    if (oids) continue
    isDamaged = true
    await fs.promises.unlink(`${dir}/.git/objects/pack/${file}`)
    await fs.promises
      .unlink(`${dir}/.git/objects/pack/${name}.pack`)
      .catch(() => undefined)
  }
  for (const start of await listNames(worktree, 'objects')) {
    if (!/^[0-9a-f]{2}$/.test(start)) continue
    for (const rest of await listNames(worktree, `objects/${start}`)) {
      const oid = start + rest
      await fs.promises
        .readFile(`${dir}/.git/objects/${start}/${rest}`)
        .catch(orMissing)
      try {
        await git.readObject({ fs, dir, oid })
        known.add(oid)
      } catch {
        isDamaged = true
        await fs.promises.unlink(`${dir}/.git/objects/${start}/${rest}`)
      }
    }
  }

  // A fetch leaves out what these are said to hold already.
  const head = await resolveHeadSha(worktree)
  const tips = head ? [head] : []
  const refs = await git.listBranches({ fs, dir, remote: 'origin' })
  for (const name of refs) {
    const tip = await readRef(worktree, `refs/remotes/origin/${name}`)
    if (tip && tip !== head && (await hasCommit(worktree, tip))) tips.push(tip)
  }
  for (const tip of tips) {
    if (await isWhole(worktree, tip, known)) continue
    await startOver(worktree, store)
    return true
  }
  return isDamaged
}

// A tab that is closed while it writes can leave git files that no later run
// can read. The folder only repeats what GitHub and the project hold, so it is
// put right and `run` is tried once more.
export const withRepairedGitFolder = async <T>(
  input: GitFolderInput,
  run: () => Promise<T>
): Promise<T> => {
  try {
    return await run()
  } catch (error) {
    const isRemote =
      error instanceof RemoteUnreachableError ||
      error instanceof RemoteRefusedError ||
      error instanceof git.Errors.HttpError
    if (isRemote || !(await repairGitFolder(input).catch(() => false))) {
      throw error
    }
    return run()
  }
}
