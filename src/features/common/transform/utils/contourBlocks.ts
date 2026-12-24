import type { PathData } from '@/domain'
import type {
  AlignTarget,
  NodePositionUpdate,
  SelectionNode,
} from '@/features/common/transform/utils/transformGeometry'
import { findHoleOwners } from '@/lib/components/componentAssembly'
import { isWholeContour } from '@/lib/components/partResize'
import type { Axis } from '@/lib/curves/bezier'
import { measureInk, measurePoints, type InkBox } from '@/lib/curves/inkBox'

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
  selectedNodeIds: Iterable<string>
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
      groups.get(outline)?.push(hole)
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

export const moveBlock = (
  { paths }: ContourBlock,
  shift: Partial<Record<Axis, number>>
): NodePositionUpdate[] => {
  const x = Math.round(shift.x ?? 0)
  const y = Math.round(shift.y ?? 0)
  return x === 0 && y === 0
    ? []
    : paths.flatMap((path) =>
        path.nodes.map((node) => ({
          pathId: path.id,
          nodeId: node.id,
          newPos: { x: node.x + x, y: node.y + y },
        }))
      )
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

export const canAlign = ({ blocks, points }: BlockSelection) =>
  blocks.length + points.length > 1

export const alignBlocks = (
  selection: BlockSelection,
  target: AlignTarget
): NodePositionUpdate[] => {
  if (!canAlign(selection)) return []
  const [axis, place] = placeOf(measureSelection(selection), target)
  const line = Math.round(place)
  return [
    ...selection.points
      .filter((point) => point[axis] !== line)
      .map(({ pathId, nodeId, x, y }) => ({
        pathId,
        nodeId,
        newPos: { x, y, [axis]: line },
      })),
    ...selection.blocks.flatMap((block) =>
      moveBlock(block, { [axis]: place - placeOf(block.box, target)[1] })
    ),
  ]
}

export const canCenter = ({ blocks, points }: BlockSelection) =>
  blocks.length > 0 && points.length === 0

// All that is selected moves together.
export const centerBlocks = (
  selection: BlockSelection,
  axis: Axis,
  middle: number
): NodePositionUpdate[] => {
  if (!canCenter(selection)) return []
  const target = axis === 'x' ? 'centerX' : 'middleY'
  const [, place] = placeOf(measureSelection(selection), target)
  return selection.blocks.flatMap((block) =>
    moveBlock(block, { [axis]: middle - place })
  )
}
