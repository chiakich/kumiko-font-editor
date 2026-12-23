import type { FontData, PathData, PathNode } from '@/domain'
import { getNodeSegmentType, isOffCurveNode } from '@/domain'
import type { Point } from '@/lib/curves/bezier'
import {
  getArea,
  hasOwnOutline,
  readStroke,
  withStroke,
  type Stroke,
} from '@/lib/strokes/stroke'
import { mapLine, measureLineBox } from '@/lib/strokes/strokeLine'
import { outlineStroke } from '@/lib/strokes/strokeOutline'

export type OutlineKind = 'cubic' | 'quadratic'

const findCurveKind = (paths: PathData[]): OutlineKind | null => {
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
  return null
}

// A layer can only have one kind of curve. An empty one gets that of its font,
// which not every format tells.
export const pickOutlineKind = (
  paths: PathData[],
  font?: Pick<FontData, 'settings' | 'glyphs'> | null
): OutlineKind => {
  const known = findCurveKind(paths) ?? font?.settings?.outlineType
  if (known) return known
  for (const id in font?.glyphs) {
    for (const layer of Object.values(font.glyphs[id]!.layers ?? {})) {
      const kind = findCurveKind(layer.paths)
      if (kind) return kind
    }
  }
  return 'cubic'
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

export const reuseIds = (nodes: PathNode[], before: PathNode[]) =>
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
const LEVEL = 0.002

interface Transform {
  move: Move
  // Set when nothing is turned or slanted.
  scaling: { x: Scaling; y: Scaling } | null
}

interface Scaling {
  scale: number
  offset: number
}

// Reads the move that took all points from one place to the other. Null when
// they did not move as one.
const readTransform = (before: Point[], after: Point[]): Transform | null => {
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
  const didMoveAsOne = before.every((point, index) => {
    const { x, y } = move(point)
    return (
      Math.abs(x - after[index]!.x) <= MAX_ERROR &&
      Math.abs(y - after[index]!.y) <= MAX_ERROR
    )
  })
  if (!didMoveAsOne) return null
  const isUpright = Math.abs(toX[1]!) < LEVEL && Math.abs(toY[0]!) < LEVEL
  return {
    move,
    scaling: isUpright
      ? {
          x: { scale: toX[0]!, offset: toX[2]! - toX[0]! * middle.x },
          y: { scale: toY[1]!, offset: toY[2]! - toY[1]! * middle.y },
        }
      : null,
  }
}

type Range = readonly [number, number]

// The outline is to fill the box that it was scaled to. As its weight does
// not change, the centre line has to stay as far from the edges as it was.
const scaleInside = (
  { scale, offset }: Scaling,
  outer: Range,
  inner: Range
): ((value: number) => number) => {
  const plain = (value: number) => value * scale + offset
  const size = inner[1] - inner[0]
  if (size < 1) return plain
  const side = Math.sign(scale)
  const start = plain(outer[0]) + side * (inner[0] - outer[0])
  const end = plain(outer[1]) - side * (outer[1] - inner[1])
  return (end - start) * side < 1
    ? plain
    : (value) => start + ((value - inner[0]) * (end - start)) / size
}

const moveStroke = (
  path: PathData,
  { move, scaling }: Transform,
  kind: OutlineKind
): PathData | null => {
  const stroke = readStroke(path)
  if (!stroke) return null
  if (!scaling) {
    return drawStroke(
      path,
      { ...stroke, line: mapLine(stroke.line, move) },
      kind
    )
  }
  const points = path.nodes.filter((node) => !isOffCurveNode(node))
  const rangeOf = (axis: 'x' | 'y'): Range => {
    const values = points.map((point) => point[axis])
    return [Math.min(...values), Math.max(...values)]
  }
  const inner = measureLineBox(stroke.line)
  const toX = scaleInside(scaling.x, rangeOf('x'), inner.x)
  const toY = scaleInside(scaling.y, rangeOf('y'), inner.y)
  const line = mapLine(stroke.line, ({ x, y }) => ({ x: toX(x), y: toY(y) }))
  return drawStroke(path, { ...stroke, line }, kind)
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
  const transform = isShifted ? null : readTransform(before.nodes, after)
  return transform && moveStroke(before, transform, kind)
}

// For changes that leave the shape as it is, like another start point.
export const keepStroke = (before: PathData, nodes: PathNode[]): PathData => {
  const stroke = readStroke(before)
  return stroke ? withStroke(before, nodes, stroke) : { ...before, nodes }
}
