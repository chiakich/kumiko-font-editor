import { isOffCurveNode, type PathData } from '@/domain'
import { findAttachedHandleIndices } from '@/features/editor/tools/PointerTool/selection'

// The handles beside selected nodes, which go along with them, as path:node.
export const listAttachedHandleKeys = (
  { id, closed, nodes }: PathData,
  selected: ReadonlySet<string>
): string[] => {
  const isSelected = (index: number) =>
    selected.has(`${id}:${nodes[index]!.id}`)
  const outline = {
    getPoint: (index: number) => {
      const node = nodes[index]!
      const type = isOffCurveNode(node) ? 'offCurveCubic' : 'onCurve'
      return { x: node.x, y: node.y, type } as const
    },
    contourInfo: [{ endPoint: nodes.length - 1, isClosed: closed }],
  }
  return nodes.flatMap((node, index) =>
    isSelected(index) && !isOffCurveNode(node)
      ? findAttachedHandleIndices(outline, index, isSelected).map(
          (handle) => `${id}:${nodes[handle]!.id}`
        )
      : []
  )
}
