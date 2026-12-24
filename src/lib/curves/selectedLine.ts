import { isOffCurveNode, type PathData } from '@/domain'

// The straight piece between two selected neighbours. A click on a line
// selects both of its ends.
export const findSelectedLine = (
  paths: PathData[],
  selectedNodeIds: string[]
) => {
  if (selectedNodeIds.length !== 2) return null
  const [pathId] = selectedNodeIds[0]!.split(':')
  const path = paths.find(({ id }) => id === pathId)
  if (!path) return null
  const selected = new Set(selectedNodeIds)
  const start = path.nodes.findIndex((node, index) => {
    const next =
      path.nodes[index + 1] ?? (path.closed ? path.nodes[0] : undefined)
    return (
      next &&
      next !== node &&
      !isOffCurveNode(node) &&
      !isOffCurveNode(next) &&
      selected.has(`${pathId}:${node.id}`) &&
      selected.has(`${pathId}:${next.id}`)
    )
  })
  return start < 0
    ? null
    : {
        pathId: pathId!,
        startNodeId: path.nodes[start]!.id,
        endNodeId: path.nodes[(start + 1) % path.nodes.length]!.id,
        type: 'line' as const,
      }
}
