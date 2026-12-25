import { isOffCurveNode, type PathData } from '@/domain'
import type { NodePositionUpdate } from '@/features/common/transform/utils/transformGeometry'
import { mix, type Point } from '@/lib/curves/bezier'

// Handles that go along with the selected node at one end, or at both.
interface HandleRun {
  from: string
  to: string | null
  handles: Array<Point & { key: string; nodeId: string }>
}

const listHandleRuns = (
  { id, closed, nodes }: PathData,
  selected: ReadonlySet<string>
): HandleRun[] => {
  const keyOf = (index: number) => `${id}:${nodes[index]!.id}`
  const step = (index: number, by: number) => {
    const next = index + by
    if (nodes[next]) return next
    return closed ? (next + nodes.length) % nodes.length : null
  }
  return nodes.flatMap((node, start) => {
    if (isOffCurveNode(node) || !selected.has(keyOf(start))) return []
    return [-1, 1].flatMap((by): HandleRun[] => {
      const run: number[] = []
      let end = step(start, by)
      while (end !== null && end !== start && isOffCurveNode(nodes[end]!)) {
        run.push(end)
        end = step(end, by)
      }
      const isBetween = end !== null && selected.has(keyOf(end))
      // The node at its other end lists it.
      if (run.length === 0 || (isBetween && by === -1)) return []
      const own = isBetween || end === null ? run : run.slice(0, 1)
      return [
        {
          from: keyOf(start),
          to: isBetween ? keyOf(end!) : null,
          handles: own.map((index) => {
            const { id: nodeId, x, y } = nodes[index]!
            return { key: keyOf(index), nodeId, x, y }
          }),
        },
      ]
    })
  })
}

// The handles beside selected nodes, which go along with them, as path:node.
export const listAttachedHandleKeys = (
  path: PathData,
  selected: ReadonlySet<string>
): string[] =>
  listHandleRuns(path, selected).flatMap(({ handles }) =>
    handles.map(({ key }) => key)
  )

// Moves the handles outside of the selection just as far as their node, as they
// can lie far away from what is scaled. Those between two selected nodes keep
// their own place, if they have one.
export const carryHandles = (
  paths: PathData[],
  selected: ReadonlySet<string>,
  updates: NodePositionUpdate[]
): NodePositionUpdate[] => {
  const places = new Map(
    updates.map((update) => [`${update.pathId}:${update.nodeId}`, update])
  )
  for (const path of paths) {
    const nodes = new Map(path.nodes.map((node) => [node.id, node]))
    const shiftOf = (key: string): Point => {
      const update = places.get(key)
      const node = update && nodes.get(update.nodeId)
      return node
        ? { x: update.newPos.x - node.x, y: update.newPos.y - node.y }
        : { x: 0, y: 0 }
    }
    for (const { from, to, handles } of listHandleRuns(path, selected)) {
      const start = shiftOf(from)
      const end = to === null ? start : shiftOf(to)
      handles.forEach(({ key, nodeId, x, y }, index) => {
        if (selected.has(key) || (to !== null && places.has(key))) return
        const share = handles.length === 1 ? 0.5 : index / (handles.length - 1)
        const by = mix(start, end, share)
        if (by.x === 0 && by.y === 0 && !places.has(key)) return
        places.set(key, {
          pathId: path.id,
          nodeId,
          newPos: { x: x + by.x, y: y + by.y },
        })
      })
    }
  }
  return [...places.values()]
}
