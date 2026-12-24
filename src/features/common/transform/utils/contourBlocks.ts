import type { PathData, PathNode } from '@/domain'
import type {
  AlignTarget,
  NodePositionUpdate,
  SelectionNode,
} from '@/features/common/transform/utils/transformGeometry'
import { findHoleOwners } from '@/lib/components/componentAssembly'
import { isWholeContour } from '@/lib/components/partResize'
import type { Axis } from '@/lib/curves/bezier'
import { measureInk, measurePoints, type InkBox } from '@/lib/curves/inkBox'
import { spaceEvenly, type SpacingBlocker } from '@/lib/spacing/evenSpacing'

// An outline with its holes, which keeps its shape.
export interface ContourBlock {
  paths: PathData[]
  box: InkBox
}

export interface BlockSelection {
  blocks: ContourBlock[]
  // Selected points of contours that are not selected as a whole.
  points: SelectionNode[]
}

export const readBlockSelection = (
  paths: PathData[],
  selectedNodeIds: Iterable<string>,
  // Holes that must not move along with their outline.
  lockedPathIds?: ReadonlySet<string>
): BlockSelection => {
  const selected = new Set(selectedNodeIds)
  if (selected.size === 0) return { blocks: [], points: [] }
  const whole = new Set(
    paths.filter(
      (path) => path.nodes.length > 0 && isWholeContour(path, selected)
    )
  )
  const owners =
    whole.size > 0
      ? findHoleOwners(paths.filter(({ closed }) => closed))
      : new Map<PathData, PathData>()
  const groups = new Map([...whole].map((path) => [path, [path]]))
  for (const [hole, outline] of owners) {
    // A double-click selects the outline alone.
    if (whole.has(outline)) {
      groups.delete(hole)
      if (!lockedPathIds?.has(hole.id)) groups.get(outline)?.push(hole)
    }
  }
  const moving = new Set([...groups.values()].flat())
  return {
    blocks: [...groups.values()].map((own) => ({
      paths: own,
      box: measureInk(own),
    })),
    points: paths
      .filter((path) => !moving.has(path))
      .flatMap((path) =>
        path.nodes.flatMap(({ id, x, y }) =>
          selected.has(`${path.id}:${id}`)
            ? [{ pathId: path.id, nodeId: id, x, y }]
            : []
        )
      ),
  }
}

const shiftNode = <T extends SelectionNode | PathNode>(
  node: T,
  axis: Axis,
  by: number
): T => ({
  ...node,
  x: Math.round(axis === 'x' ? node.x + by : node.x),
  y: Math.round(axis === 'y' ? node.y + by : node.y),
})

const shiftBlock = (
  block: ContourBlock,
  axis: Axis,
  by: number
): ContourBlock => {
  if (by === 0) return block
  const paths = block.paths.map((path) => ({
    ...path,
    nodes: path.nodes.map((node) => shiftNode(node, axis, by)),
  }))
  return { paths, box: measureInk(paths) }
}

const MAX_ROUNDS = 8

// Nodes are kept in whole units and can end up beside the place that they were
// meant for, so this repeats until another press would change nothing.
const settle = (
  selection: BlockSelection,
  move: (selection: BlockSelection) => BlockSelection
): NodePositionUpdate[] => {
  const listItems = ({ blocks, points }: BlockSelection) => [
    ...blocks,
    ...points,
  ]
  let moved = selection
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const before = listItems(moved)
    moved = move(moved)
    if (listItems(moved).every((item, index) => item === before[index])) break
  }
  return [
    ...moved.points
      .filter((point, index) => point !== selection.points[index])
      .map(({ pathId, nodeId, x, y }) => ({
        pathId,
        nodeId,
        newPos: { x, y },
      })),
    ...moved.blocks
      .filter((block, index) => block !== selection.blocks[index])
      .flatMap(({ paths }) => paths)
      .flatMap((path) =>
        path.nodes.map(({ id, x, y }) => ({
          pathId: path.id,
          nodeId: id,
          newPos: { x, y },
        }))
      ),
  ]
}

const measureSelection = ({ blocks, points }: BlockSelection) =>
  measurePoints([
    ...points,
    ...blocks.flatMap(({ box }) => [
      { x: box.xMin, y: box.yMin },
      { x: box.xMax, y: box.yMax },
    ]),
  ])

const placeOf = (box: InkBox, target: AlignTarget): [Axis, number] =>
  ({
    left: ['x', box.xMin] as [Axis, number],
    centerX: ['x', (box.xMin + box.xMax) / 2] as [Axis, number],
    right: ['x', box.xMax] as [Axis, number],
    top: ['y', box.yMax] as [Axis, number],
    middleY: ['y', (box.yMin + box.yMax) / 2] as [Axis, number],
    bottom: ['y', box.yMin] as [Axis, number],
  })[target]

// A single line of two points can only be levelled.
const loosenLine = (selection: BlockSelection): BlockSelection => {
  const { blocks, points } = selection
  const [path] = blocks[0]?.paths ?? []
  return blocks.length === 1 &&
    points.length === 0 &&
    !path!.closed &&
    path!.nodes.length === 2
    ? {
        blocks: [],
        points: path!.nodes.map(({ id, x, y }) => ({
          pathId: path!.id,
          nodeId: id,
          x,
          y,
        })),
      }
    : selection
}

export const canAlign = (selection: BlockSelection) => {
  const { blocks, points } = loosenLine(selection)
  return blocks.length + points.length > 1
}

const alignOnce = (
  selection: BlockSelection,
  target: AlignTarget
): BlockSelection => {
  const [axis, place] = placeOf(measureSelection(selection), target)
  const line = Math.round(place)
  return {
    points: selection.points.map((point) =>
      point[axis] === line ? point : shiftNode(point, axis, line - point[axis])
    ),
    blocks: selection.blocks.map((block) => {
      const own = placeOf(block.box, target)[1]
      if (Math.abs(place - own) < 1) return block
      const isInUnits = block.paths.every(({ nodes }) =>
        nodes.every((node) => Number.isInteger(node[axis]))
      )
      return shiftBlock(
        block,
        axis,
        isInUnits ? Math.round(place - own) : line - own
      )
    }),
  }
}

export const alignBlocks = (selection: BlockSelection, target: AlignTarget) =>
  canAlign(selection)
    ? settle(loosenLine(selection), (moved) => alignOnce(moved, target))
    : []

export const canCenter = ({ blocks, points }: BlockSelection) =>
  blocks.length > 0 && points.length === 0

// All that is selected moves together.
export const centerBlocks = (
  selection: BlockSelection,
  axis: Axis,
  middle: number
) => {
  if (!canCenter(selection)) return []
  const target = axis === 'x' ? 'centerX' : 'middleY'
  return settle(selection, (moved) => {
    const [, place] = placeOf(measureSelection(moved), target)
    const by = Math.abs(middle - place) <= 0.5 ? 0 : Math.round(middle - place)
    return {
      points: moved.points,
      blocks: moved.blocks.map((block) => shiftBlock(block, axis, by)),
    }
  })
}

export type BlockSpacing =
  // Without updates, isEven tells whether really all of the white is the same.
  | { updates: NodePositionUpdate[]; isEven: boolean; blocker: null }
  | { updates: null; blocker: SpacingBlocker }

export const spaceBlocks = (
  selection: BlockSelection,
  axis: Axis
): BlockSpacing => {
  if (selection.points.length > 0) return { updates: null, blocker: 'few' }
  const measure = ({ blocks }: BlockSelection) =>
    spaceEvenly(
      blocks.map(({ paths }) => paths),
      axis
    )
  const spacing = measure(selection)
  if (spacing.blocker) return { updates: null, blocker: spacing.blocker }
  return {
    updates: settle(selection, (moved) => {
      const { shifts } = moved === selection ? spacing : measure(moved)
      return {
        points: moved.points,
        blocks: moved.blocks.map((block, index) =>
          shiftBlock(block, axis, shifts?.[index] ?? 0)
        ),
      }
    }),
    isEven: spacing.isEven,
    blocker: null,
  }
}
