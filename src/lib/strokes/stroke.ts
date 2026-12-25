import type { PathData, PathNode, PathStroke, StrokeNode } from '@/domain'
import { hashString } from '@/lib/hash'

// A stroke with its centre line where it is on the canvas.
export interface Stroke extends Omit<PathStroke, 'outline'> {
  isClockwise?: boolean
}

// Percent of the weight, for either end.
export const MAX_END_WEIGHT = 200

const toUnit = (value: number) => Math.round(value * 10) / 10 + 0

// The same wherever the contour is, so that moving it changes nothing.
const describeNodes = (nodes: PathNode[]) => {
  const { x, y } = nodes[0] ?? { x: 0, y: 0 }
  const outline = nodes.map(
    (node) =>
      `${node.kind === 'offcurve' ? 'o' : 'p'}${toUnit(node.x - x)},${toUnit(node.y - y)}`
  )
  // The letter keeps a hash of digits only from being read as a number.
  return `h${hashString(outline.join(' '))}`
}

// Tells an outline together with the stroke that it was made from.
export const describeOutline = (
  nodes: PathNode[],
  { line, weight, cut, startWeight, endWeight }: Omit<PathStroke, 'outline'>
) => {
  const points = line.map(
    ({ x, y, kind, smooth }) =>
      `${kind === 'offcurve' ? 'o' : smooth ? 's' : 'p'}${toUnit(x)},${toUnit(y)}`
  )
  const numbers = [weight.x, weight.y, startWeight, endWeight].map(toUnit)
  return `${describeNodes(nodes)}-${hashString([...points, ...numbers, cut].join(' '))}`
}

// Sums like 171.28999999999996 would be noise in files.
const add = (a: number, b: number) => Math.round((a + b) * 1e4) / 1e4 + 0

const moveLine = (line: StrokeNode[], x: number, y: number) =>
  line.map((node) => ({ ...node, x: add(node.x, x), y: add(node.y, y) }))

export const getArea = (nodes: PathNode[]) =>
  nodes.reduce((sum, node, index) => {
    const next = nodes[(index + 1) % nodes.length]!
    return sum + node.x * next.y - next.x * node.y
  }, 0) / 2

export const hasOwnOutline = ({ stroke, closed, nodes }: PathData) =>
  Boolean(stroke) &&
  closed &&
  nodes.length > 0 &&
  stroke!.outline === describeOutline(nodes, stroke!)

export const readStroke = (path: PathData): Stroke | null => {
  const { stroke, nodes } = path
  if (!stroke || !hasOwnOutline(path)) {
    return null
  }
  const { line, weight, cut, startWeight, endWeight } = stroke
  return {
    line: moveLine(line, nodes[0]!.x, nodes[0]!.y),
    weight: { ...weight },
    cut,
    startWeight,
    endWeight,
    isClockwise: getArea(nodes) < 0,
  }
}

const strokes = new WeakMap<PathData, Stroke | null>()

// For paths out of the store, which never change.
export const getStroke = (path: PathData): Stroke | null => {
  if (!path.stroke) {
    return null
  }
  if (!strokes.has(path)) {
    strokes.set(path, readStroke(path))
  }
  return strokes.get(path)!
}

export const withStroke = (
  path: PathData,
  nodes: PathNode[],
  { line, weight, cut, startWeight, endWeight }: Stroke
): PathData => {
  const stroke = {
    line: moveLine(line, -nodes[0]!.x, -nodes[0]!.y),
    weight: { x: weight.x, y: weight.y },
    cut,
    startWeight,
    endWeight,
  }
  const outline = describeOutline(nodes, stroke)
  return { ...path, closed: true, nodes, stroke: { ...stroke, outline } }
}

export const withoutStroke = (path: PathData): PathData => {
  const plain = { ...path }
  delete plain.stroke
  return plain
}
