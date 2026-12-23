import type { PathData, PathNode } from '@/domain'

const keyOf = (pathId: string, nodeId: string) => `${pathId}:${nodeId}`

// Makes an edit in another master by lending its points the ids of the edited
// one. Both must have the same paths and points.
export const followEdit = (
  edited: PathData[],
  own: PathData[],
  edit: (paths: PathData[]) => PathData[] | null
): PathData[] | null => {
  const lent = own.map((path, index) => ({
    ...path,
    id: edited[index]!.id,
    nodes: path.nodes.map((node, at) => ({
      ...node,
      id: edited[index]!.nodes[at]!.id,
    })),
  }))
  // Some files name the points of every path n0, n1 and so on.
  const byPath = new Map<string, PathNode>()
  const byId = new Map<string, PathNode | null>()
  const originals = new Map<PathNode, PathNode>()
  lent.forEach((path, index) =>
    path.nodes.forEach((node, at) => {
      const original = own[index]!.nodes[at]!
      originals.set(node, original)
      byPath.set(keyOf(path.id, node.id), original)
      byId.set(node.id, byId.has(node.id) ? null : original)
    })
  )
  const pathIndices = new Map(lent.map(({ id }, index) => [id, index]))
  const giveBack = (pathId: string, node: PathNode): PathNode => {
    const unchanged = originals.get(node)
    if (unchanged) return unchanged
    const original = byPath.get(keyOf(pathId, node.id)) ?? byId.get(node.id)
    if (!original) return node
    // Whether a point is smooth is up to each master.
    return node.kind === 'oncurve' && original.kind === 'oncurve'
      ? { ...node, id: original.id, smooth: original.smooth }
      : { ...node, id: original.id }
  }
  return (
    edit([...lent])?.map((path) => {
      const index = pathIndices.get(path.id)
      if (index !== undefined && lent[index] === path) return own[index]!
      return {
        ...path,
        id: index === undefined ? path.id : own[index]!.id,
        nodes: path.nodes.map((node) => giveBack(path.id, node)),
      }
    }) ?? null
  )
}
