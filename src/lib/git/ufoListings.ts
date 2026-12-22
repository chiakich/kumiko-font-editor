import { listProjectedLayers } from '@/lib/git/projectAdapters'
import { readPlistDict } from '@/lib/git/localChanges'
import type { GitWorktree } from '@/lib/git/worktree'
import type { KumikoProjectUfoSource } from '@/lib/github/sync/kumikoUfoSync'

export interface ListedTree {
  oids: ReadonlyMap<string, string>
  // .glif files no contents.plist names. An import ignores them, so they must
  // never count as a glyph arriving, changing or staying.
  leftovers: ReadonlyMap<string, string>
  nameByPath: ReadonlyMap<string, string>
}

export const readListedTree = async (
  worktree: GitWorktree,
  sources: readonly KumikoProjectUfoSource[],
  treeOids: ReadonlyMap<string, string>
): Promise<ListedTree> => {
  const nameByPath = new Map<string, string>()
  const listedDirs = new Set<string>()
  for (const source of sources) {
    for (const layer of listProjectedLayers(source)) {
      const dir = `${source.relativePath}/${layer.glyphDir}`
      const listingOid = treeOids.get(`${dir}/contents.plist`)
      if (!listingOid) {
        continue
      }
      listedDirs.add(dir)
      const listing = await readPlistDict(worktree, listingOid)
      for (const [name, fileName] of Object.entries(listing)) {
        nameByPath.set(`${dir}/${String(fileName)}`, name)
      }
    }
  }
  const oids = new Map<string, string>()
  const leftovers = new Map<string, string>()
  for (const [path, oid] of treeOids) {
    const isLeftover =
      path.endsWith('.glif') &&
      !nameByPath.has(path) &&
      listedDirs.has(path.slice(0, path.lastIndexOf('/')))
    ;(isLeftover ? leftovers : oids).set(path, oid)
  }
  return { oids, leftovers, nameByPath }
}
