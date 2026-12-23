// Resizes contours by hand, with the stroke weight kept where that works.

import { isOffCurveNode, type PathData } from '@/domain'
import type { AlignTransform, Rect } from '@/lib/components/componentAssembly'
import { measurePiece } from '@/lib/components/outlinePieces'
import { fitPart, type PartScalingIssue } from '@/lib/components/partScaling'
import type { Point } from '@/lib/components/partScaling/outline'

export type ResizeNote = 'noRoom' | 'tooLarge' | 'check'

export interface SelectedPart {
  paths: PathData[]
  // Why the strokes of this selection cannot be kept.
  blocker: 'open' | 'partial' | null
  hasWholeContour: boolean
}

export const findSelectedPart = (
  paths: PathData[],
  selectedNodeIds: Iterable<string>
): SelectedPart => {
  const selected = new Set(selectedNodeIds)
  const touched = paths.filter((path) =>
    path.nodes.some((node) => selected.has(`${path.id}:${node.id}`))
  )
  // Handles follow their points, so only a contour without points needs them.
  const isWhole = (path: PathData) => {
    const points = path.nodes.filter((node) => !isOffCurveNode(node))
    return (points.length > 0 ? points : path.nodes).every((node) =>
      selected.has(`${path.id}:${node.id}`)
    )
  }
  return {
    paths: touched,
    blocker: touched.some((path) => !path.closed)
      ? 'open'
      : touched.every(isWhole)
        ? null
        : 'partial',
    hasWholeContour: touched.some((path) => path.closed && isWhole(path)),
  }
}

const readAxis = (before: number[], after: number[]) => {
  const low = before.indexOf(Math.min(...before))
  const high = before.indexOf(Math.max(...before))
  const size = before[high]! - before[low]!
  const scale = size > 0 ? (after[high]! - after[low]!) / size : 1
  return { scale, offset: after[low]! - scale * before[low]! }
}

// Reads the scaling off the moved points, whichever way it came about.
export const readScaling = (
  before: Point[],
  after: Point[]
): AlignTransform => {
  const x = readAxis(
    before.map((point) => point.x),
    after.map((point) => point.x)
  )
  const y = readAxis(
    before.map((point) => point.y),
    after.map((point) => point.y)
  )
  return {
    scaleX: x.scale,
    scaleY: y.scale,
    offsetX: x.offset,
    offsetY: y.offset,
  }
}

export const scalePaths = (
  paths: PathData[],
  { scaleX, scaleY, offsetX, offsetY }: AlignTransform
): PathData[] =>
  paths.map((path) => ({
    ...path,
    nodes: path.nodes.map((node) => ({
      ...node,
      x: node.x * scaleX + offsetX,
      y: node.y * scaleY + offsetY,
    })),
  }))

// A side that stays put must not be rounded away from a curve's edge.
const settleSide = (before: number, after: number, step: number) =>
  Math.abs(after - before) < 0.01 ? before : Math.round(after / step) * step

const settleBox = (
  before: Rect,
  { scaleX, scaleY, offsetX, offsetY }: AlignTransform,
  step: number
): Rect => ({
  xMin: settleSide(before.xMin, before.xMin * scaleX + offsetX, step),
  xMax: settleSide(before.xMax, before.xMax * scaleX + offsetX, step),
  yMin: settleSide(before.yMin, before.yMin * scaleY + offsetY, step),
  yMax: settleSide(before.yMax, before.yMax * scaleY + offsetY, step),
})

// The nodes of whole contours all move, handles that were not selected too.
export const moveWholePart = (
  { paths, blocker }: Pick<SelectedPart, 'paths' | 'blocker'>,
  before: Point[],
  after: Point[],
  keepsStrokes: boolean
) => {
  if (blocker || paths.length === 0) {
    return null
  }
  const scaling = readScaling(before, after)
  return keepsStrokes
    ? resizePart(paths, scaling)
    : { paths: scalePaths(paths, scaling), note: null }
}

const NO_ROOM: PartScalingIssue[] = [
  'tooSmall',
  'crossing',
  'flippedContour',
  'collapsedCounter',
]
// The strokes are as good as they can be there, which still beats plain ones.
const TO_CHECK: PartScalingIssue[] = [
  'unevenStems',
  'thinnedStems',
  'distortedDetails',
]
const UNMEASURED: PartScalingIssue[] = [
  'empty',
  'invalidBox',
  'openPath',
  'noStems',
]

const isSameShape = (left: PathData[], right: PathData[]) =>
  left.every((path, pathIndex) =>
    path.nodes.every((node, index) => {
      const other = right[pathIndex]!.nodes[index]!
      return Math.abs(node.x - other.x) <= 1 && Math.abs(node.y - other.y) <= 1
    })
  )

export const resizePart = (
  paths: PathData[],
  scaling: AlignTransform,
  step = 1
): { paths: PathData[]; note: ResizeNote | null } => {
  const plain = scalePaths(paths, scaling)
  const mirror = {
    scaleX: scaling.scaleX < 0 ? -1 : 1,
    scaleY: scaling.scaleY < 0 ? -1 : 1,
    offsetX: 0,
    offsetY: 0,
  }
  const source = scalePaths(paths, mirror)
  const bounds = measurePiece(source)
  const box = settleBox(
    bounds,
    {
      ...scaling,
      scaleX: Math.abs(scaling.scaleX),
      scaleY: Math.abs(scaling.scaleY),
    },
    step
  )
  const hasNewSize =
    Math.abs(box.xMax - box.xMin - bounds.xMax + bounds.xMin) >= 0.5 ||
    Math.abs(box.yMax - box.yMin - bounds.yMax + bounds.yMin) >= 0.5
  if (!hasNewSize) {
    return { paths: plain, note: null }
  }
  const fitted = fitPart(source, box, { holdsUnscaledAxis: true })
  const has = (issues: PartScalingIssue[]) =>
    fitted.issues.some((issue) => issues.includes(issue))
  if (has(UNMEASURED)) {
    return { paths: plain, note: null }
  }
  if (has(['tooManyNodes'])) {
    return { paths: plain, note: 'tooLarge' }
  }
  if (has(NO_ROOM)) {
    return {
      paths: plain,
      note: isSameShape(plain, fitted.paths) ? null : 'noRoom',
    }
  }
  return {
    paths: fitted.paths,
    note: has(TO_CHECK) && !isSameShape(plain, fitted.paths) ? 'check' : null,
  }
}
