import '@/lib/git/nodeGlobals'
import git, { type TreeEntry } from 'isomorphic-git'
import type { GitWorktree } from '@/lib/git/gitFileSystem'

// path → blob OID to write, or null to delete.
export type TreeChanges = ReadonlyMap<string, string | null>

export const hasCommit = async (worktree: GitWorktree, oid: string) => {
  try {
    const { type } = await git.readObject({
      fs: worktree.fs,
      dir: worktree.dir,
      oid,
    })
    return type === 'commit'
  } catch {
    return false
  }
}

// Throws rather than returning a partial map: callers decide what a commit
// keeps or drops from this, so a failed read must not look like an empty tree.
export const readTreeOids = async (
  worktree: GitWorktree,
  commit: string | null
) => {
  const oids = new Map<string, string>()
  if (!commit) {
    return oids
  }
  await git.walk({
    fs: worktree.fs,
    dir: worktree.dir,
    trees: [git.TREE({ ref: commit })],
    map: async (path, [entry]) => {
      if (!entry || path === '.' || (await entry.type()) !== 'blob') {
        return
      }
      oids.set(path, await entry.oid())
    },
  })
  return oids
}

export const writeTextBlob = (worktree: GitWorktree, text: string) =>
  git.writeBlob({
    fs: worktree.fs,
    dir: worktree.dir,
    blob: new TextEncoder().encode(text),
  })

const writeChangedTree = async (
  worktree: GitWorktree,
  treeOid: string | null,
  changes: TreeChanges
): Promise<string | null> => {
  const entries = new Map<string, TreeEntry>()
  if (treeOid) {
    const { tree } = await git.readTree({
      fs: worktree.fs,
      dir: worktree.dir,
      oid: treeOid,
    })
    tree.forEach((entry) => entries.set(entry.path, entry))
  }

  const nested = new Map<string, Map<string, string | null>>()
  for (const [path, oid] of changes) {
    const slash = path.indexOf('/')
    if (slash >= 0) {
      const name = path.slice(0, slash)
      const child = nested.get(name) ?? new Map<string, string | null>()
      child.set(path.slice(slash + 1), oid)
      nested.set(name, child)
    } else if (oid === null) {
      entries.delete(path)
    } else {
      entries.set(path, {
        mode: entries.get(path)?.mode ?? '100644',
        path,
        oid,
        type: 'blob',
      })
    }
  }
  for (const [name, childChanges] of nested) {
    const existing = entries.get(name)
    const oid = await writeChangedTree(
      worktree,
      existing?.type === 'tree' ? existing.oid : null,
      childChanges
    )
    if (oid) {
      entries.set(name, { mode: '040000', path: name, oid, type: 'tree' })
    } else {
      entries.delete(name)
    }
  }

  return entries.size === 0
    ? null
    : git.writeTree({
        fs: worktree.fs,
        dir: worktree.dir,
        tree: [...entries.values()],
      })
}

// Builds the tree straight from the parent instead of from the index. Every
// path not named in `changes` is the parent's by construction, so a commit
// cannot drop or revert a file nobody asked to touch.
export const writeTreeFrom = async (
  worktree: GitWorktree,
  parent: string | null,
  changes: TreeChanges
) =>
  (await writeChangedTree(worktree, parent, changes)) ??
  git.writeTree({ fs: worktree.fs, dir: worktree.dir, tree: [] })
