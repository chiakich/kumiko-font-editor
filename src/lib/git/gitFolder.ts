import '@/lib/git/nodeGlobals'
import git from 'isomorphic-git'
import {
  readRef,
  resolveHeadSha,
  suspendContentHead,
  UNKNOWN_SHA,
} from '@/lib/git/contentHead'
import { orMissing } from '@/lib/git/gitFileSystem'
import { createOpfsFileStore } from '@/lib/git/opfsFileStore'
import { ExpectedSyncError } from '@/lib/git/remoteErrors'
import { openGitWorktree, type GitWorktree } from '@/lib/git/worktree'
import type { FileStore } from '@/lib/git/fileStore'

interface GitFolderInput {
  projectId: string
  store?: FileStore
}

// Throws what is not a missing file: nothing may be removed for want of an
// answer.
const listNames = async ({ fs, dir }: GitWorktree, path: string) =>
  (await fs.promises.readdir(`${dir}/.git/${path}`).catch(orMissing)) ?? []

const readBytes = async ({ fs, dir }: GitWorktree, path: string) =>
  ((await fs.promises.readFile(`${dir}/.git/${path}`).catch(orMissing)) ??
    new Uint8Array()) as Uint8Array

const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')

// Packs and their indexes end with the checksum of all that comes before.
const isSealed = async (bytes: Uint8Array) => {
  if (bytes.byteLength <= 40) return false
  const content = bytes.slice(0, -20)
  const sum = new Uint8Array(await crypto.subtle.digest('SHA-1', content))
  return toHex(sum) === toHex(bytes.subarray(-20))
}

const IDX_HEAD_SIZE = 8 + 256 * 4

// The objects of a pack, or null where the pack or its index is damaged.
const readPackedOids = async (
  worktree: GitWorktree,
  name: string
): Promise<string[] | null> => {
  const idx = await readBytes(worktree, `objects/pack/${name}.idx`)
  const pack = await readBytes(worktree, `objects/pack/${name}.pack`)
  if (
    !(await isSealed(idx)) ||
    !(await isSealed(pack)) ||
    toHex(pack.subarray(-20)) !== toHex(idx.subarray(-40, -20))
  ) {
    return null
  }
  const count = new DataView(idx.buffer, idx.byteOffset).getUint32(
    IDX_HEAD_SIZE - 4
  )
  return Array.from({ length: count }, (_, index) => {
    const start = IDX_HEAD_SIZE + index * 20
    return toHex(idx.subarray(start, start + 20))
  })
}

// Judged by these bytes alone, as another read could fail for its own reasons.
const isSoundObject = async (
  { fs, dir }: GitWorktree,
  oid: string,
  bytes: Uint8Array
) => {
  if (bytes.byteLength === 0) return false
  try {
    // It inflates the object and compares its checksum with the name.
    await git.readObject({
      fs: { promises: { ...fs.promises, readFile: async () => bytes } },
      dir,
      oid,
    })
    return true
  } catch (error) {
    // Out of memory.
    if (error instanceof RangeError) throw error
    return false
  }
}

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

// Whether every commit behind the tips is there, with the files of the tips and
// of what was committed here. `sound` was read before, so failing to read one of
// those now is no damage, and throws.
const isWhole = async (
  worktree: GitWorktree,
  tips: readonly string[],
  sound: ReadonlySet<string>,
  loose: ReadonlySet<string>
) => {
  const { fs, dir } = worktree
  const cache = {}
  const seen = new Set<string>([EMPTY_TREE])
  const hasFiles = async (oid: string): Promise<boolean> => {
    if (seen.has(oid)) return true
    seen.add(oid)
    if (!sound.has(oid)) return false
    const { tree } = await git.readTree({ fs, dir, oid, cache })
    for (const entry of tree) {
      if (entry.type === 'blob' && !sound.has(entry.oid)) return false
      if (entry.type === 'tree' && !(await hasFiles(entry.oid))) return false
    }
    return true
  }

  const shallow = new TextDecoder()
    .decode(await readBytes(worktree, 'shallow'))
    .split('\n')
  const commits = [...tips]
  for (const oid of commits) {
    if (seen.has(oid)) continue
    seen.add(oid)
    if (!sound.has(oid)) return false
    const { commit } = await git.readCommit({ fs, dir, oid, cache })
    if (tips.includes(oid) || loose.has(oid)) {
      if (!(await hasFiles(commit.tree))) return false
    }
    if (!shallow.includes(oid)) commits.push(...commit.parent)
  }
  return true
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

// Removes what is damaged. True if there is reason to try again.
const repairGitFolder = async ({ projectId, store: given }: GitFolderInput) => {
  const store =
    given ?? createOpfsFileStore(await navigator.storage.getDirectory())
  const worktree = await openGitWorktree({ projectId, store })
  const { fs, dir } = worktree
  const sound = new Set<string>()
  const loose = new Set<string>()
  let isDamaged = false

  for (const file of await listNames(worktree, 'objects/pack')) {
    if (!file.endsWith('.idx')) continue
    const name = file.slice(0, -'.idx'.length)
    const oids = await readPackedOids(worktree, name)
    oids?.forEach((oid) => sound.add(oid))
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
      const path = `objects/${start}/${rest}`
      if (await isSoundObject(worktree, oid, await readBytes(worktree, path))) {
        sound.add(oid)
        loose.add(oid)
      } else {
        isDamaged = true
        await fs.promises.unlink(`${dir}/.git/${path}`)
      }
    }
  }

  // A fetch leaves out what these are said to hold already.
  const head = await resolveHeadSha(worktree)
  const tips = head ? [head] : []
  for (const name of await git.listBranches({ fs, dir, remote: 'origin' })) {
    const tip = await readRef(worktree, `refs/remotes/origin/${name}`)
    if (tip && sound.has(tip)) tips.push(tip)
  }
  if (await isWhole(worktree, tips, sound, loose)) return isDamaged
  await startOver(worktree, store)
  return true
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
    const isExpected =
      error instanceof ExpectedSyncError ||
      error instanceof git.Errors.HttpError
    if (isExpected || !(await repairGitFolder(input).catch(() => false))) {
      throw error
    }
    return run()
  }
}
