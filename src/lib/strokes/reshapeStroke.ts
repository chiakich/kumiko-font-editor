import type { FontProjectSettings, PathData, PathNode } from '@/domain'
import { getNodeSegmentType, isOffCurveNode } from '@/domain'
import type { Point } from '@/lib/curves/bezier'
import {
  getArea,
  hasOwnOutline,
  readStroke,
  withStroke,
  type Stroke,
} from '@/lib/strokes/stroke'
import { mapLine } from '@/lib/strokes/strokeLine'
import { outlineStroke } from '@/lib/strokes/strokeOutline'

export type OutlineKind = 'cubic' | 'quadratic'

// A layer can only have one kind of curve.
export const pickOutlineKind = (
  paths: PathData[],
  projectKind?: FontProjectSettings['outlineType']
): OutlineKind => {
  for (const { nodes } of paths) {
    for (const [index, node] of nodes.entries()) {
      if (isOffCurveNode(node)) {
        const next = [...nodes.slice(index), ...nodes].find(
          (other) => !isOffCurveNode(other)
        )
        return getNodeSegmentType(next) === 'quadratic' ? 'quadratic' : 'cubic'
      }
    }
  }
  return projectKind ?? 'cubic'
}

// The way that the biggest contour runs, as the others go round holes.
export const runsClockwise = (paths: PathData[], kind: OutlineKind) => {
  const areas = paths
    .filter(({ closed, nodes }) => closed && nodes.length > 2)
    .map(({ nodes }) => getArea(nodes))
  const biggest = areas.reduce(
    (best, area) => (Math.abs(area) > Math.abs(best) ? area : best),
    0
  )
  return biggest === 0 ? kind === 'quadratic' : biggest < 0
}

const reuseIds = (nodes: PathNode[], before: PathNode[]) =>
  nodes.map((node, index) => ({ ...node, id: before[index]?.id ?? node.id }))

// Null when the stroke has become too small to have an outline.
export const drawStroke = (
  path: PathData,
  stroke: Stroke,
  kind: OutlineKind
): PathData | null => {
  const nodes = outlineStroke(stroke, { kind })
  return nodes && withStroke(path, reuseIds(nodes, path.nodes), stroke)
}

type Move = (point: Point) => Point

const solve = (rows: number[][], values: number[]) => {
  const [a, b, c] = rows as [number[], number[], number[]]
  const det = (p: number[], q: number[], r: number[]) =>
    p[0]! * (q[1]! * r[2]! - q[2]! * r[1]!) -
    p[1]! * (q[0]! * r[2]! - q[2]! * r[0]!) +
    p[2]! * (q[0]! * r[1]! - q[1]! * r[0]!)
  const whole = det(a, b, c)
  if (Math.abs(whole) < 1e-6) return null
  return [0, 1, 2].map((column) => {
    const swap = (row: number[], value: number) =>
      row.map((cell, index) => (index === column ? value : cell))
    return (
      det(swap(a, values[0]!), swap(b, values[1]!), swap(c, values[2]!)) / whole
    )
  })
}

const MAX_ERROR = 0.75

// Reads the move that took all points from one place to the other. Null when
// they did not move as one.
const readMove = (before: Point[], after: Point[]): Move | null => {
  const middle = {
    x: before.reduce((sum, { x }) => sum + x, 0) / before.length,
    y: before.reduce((sum, { y }) => sum + y, 0) / before.length,
  }
  const rows = [0, 1, 2].map(() => [0, 0, 0])
  const values = { x: [0, 0, 0], y: [0, 0, 0] }
  before.forEach((point, index) => {
    const cells = [point.x - middle.x, point.y - middle.y, 1]
    cells.forEach((cell, row) => {
      cells.forEach((other, column) => {
        rows[row]![column]! += cell * other
      })
      values.x[row]! += cell * after[index]!.x
      values.y[row]! += cell * after[index]!.y
    })
  })
  const toX = solve(rows, values.x)
  const toY = solve(rows, values.y)
  if (!toX || !toY) return null
  const move = ({ x, y }: Point) => {
    const cells = [x - middle.x, y - middle.y, 1]
    const sum = (factors: number[]) =>
      factors.reduce((total, factor, i) => total + factor * cells[i]!, 0)
    return { x: sum(toX), y: sum(toY) }
  }
  return before.every((point, index) => {
    const { x, y } = move(point)
    return (
      Math.abs(x - after[index]!.x) <= MAX_ERROR &&
      Math.abs(y - after[index]!.y) <= MAX_ERROR
    )
  })
    ? move
    : null
}

export const moveStroke = (
  path: PathData,
  move: Move,
  kind: OutlineKind
): PathData | null => {
  const stroke = readStroke(path)
  return (
    stroke &&
    drawStroke(path, { ...stroke, line: mapLine(stroke.line, move) }, kind)
  )
}

// A stroke that was scaled, turned or mirrored as a whole keeps its weight.
export const followMove = (
  before: PathData,
  after: PathNode[],
  kind: OutlineKind
): PathData | null => {
  if (!hasOwnOutline(before) || before.nodes.length !== after.length) {
    return null
  }
  const [first, moved] = [before.nodes[0]!, after[0]!]
  const isShifted = before.nodes.every(
    ({ x, y }, index) =>
      Math.abs(after[index]!.x - x - (moved.x - first.x)) < 0.01 &&
      Math.abs(after[index]!.y - y - (moved.y - first.y)) < 0.01
  )
  const move = isShifted ? null : readMove(before.nodes, after)
  return move && moveStroke(before, move, kind)
}

// For changes that leave the shape as it is, like another start point.
export const keepStroke = (before: PathData, nodes: PathNode[]): PathData => {
  const stroke = readStroke(before)
  return stroke ? withStroke(before, nodes, stroke) : { ...before, nodes }
}
