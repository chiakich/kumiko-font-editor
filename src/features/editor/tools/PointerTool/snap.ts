import type { Point, SceneModel } from '@/sceneView/SceneView'
import type { GuidelinePlace } from '@/domain'
import {
  snapToGuides,
  type AxisSnap,
  type SnapLine,
} from '@/features/editor/tools/PointerTool/guideSnap'
import type { GapFinder } from '@/lib/spacing/gapSnap'
import type { DragMode } from '@/features/editor/tools/PointerTool/state'

export type Axis = 'x' | 'y'

// A place to snap to on one axis, and the stretch across it to draw.
interface SnapTarget {
  value: number
  from: number
  to: number
}

export type SnapTargets = Record<Axis, SnapTarget[]>

const SNAP_DISTANCE = 8

const toDominantAxis = (dx: number, dy: number): Axis =>
  Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y'

export const constrainDelta = (
  dx: number,
  dy: number
): { dx: number; dy: number; lockedAxis: Axis } =>
  toDominantAxis(dx, dy) === 'x'
    ? { dx, dy: 0, lockedAxis: 'y' }
    : { dx: 0, dy, lockedAxis: 'x' }

// Puts a handle straight beside, above or below its node.
export const constrainHandleDelta = (
  handle: Point,
  node: Point,
  dx: number,
  dy: number
): { dx: number; dy: number; lockedAxis: Axis } =>
  toDominantAxis(handle.x + dx - node.x, handle.y + dy - node.y) === 'x'
    ? { dx, dy: node.y - handle.y, lockedAxis: 'y' }
    : { dx: node.x - handle.x, dy, lockedAxis: 'x' }

export const getMetricSnapTargets = (
  model: Pick<SceneModel, 'glyph' | 'lineMetricsHorizontalLayout'>
): SnapTargets => {
  const width = model.glyph?.glyph.xAdvance ?? 0
  const vertical = model.glyph?.vertical
  if (vertical) {
    const { top, height } = vertical
    return {
      x: [0, Math.round(width / 2), width].map((value) => ({
        value,
        from: top - height,
        to: top,
      })),
      y: [top, Math.round(top - height / 2), top - height].map((value) => ({
        value,
        from: 0,
        to: width,
      })),
    }
  }
  const heights = [
    0,
    ...Object.values(model.lineMetricsHorizontalLayout ?? {}).map(
      ({ value }) => value
    ),
  ]
  const across = { from: 0, to: width }
  const along = { from: Math.min(...heights), to: Math.max(...heights) }
  return {
    x: [0, width].map((value) => ({ value, ...along })),
    y: heights.map((value) => ({ value, ...across })),
  }
}

// Overshoots and other small offsets are drawn on purpose.
const isApproached = (diff: number, startDiff: number) =>
  startDiff === 0 || Math.abs(diff) < Math.abs(startDiff) / 2

const findSnap = (
  axis: Axis,
  delta: number,
  moved: Array<Record<Axis, number>>,
  points: Point[],
  targets: SnapTarget[],
  tolerance: number
) => {
  const cross = axis === 'x' ? 'y' : 'x'
  let best: { diff: number; target: SnapTarget } | null = null
  const consider = (diff: number, getTarget: () => SnapTarget) => {
    if (
      Math.abs(diff) <= tolerance &&
      isApproached(diff, diff + delta) &&
      (!best || Math.abs(diff) < Math.abs(best.diff))
    ) {
      best = { diff, target: getTarget() }
    }
  }
  for (const point of moved) {
    const across = point[cross]
    for (const candidate of points) {
      consider(candidate[axis] - point[axis], () => ({
        value: candidate[axis],
        from: Math.min(candidate[cross], across),
        to: Math.max(candidate[cross], across),
      }))
    }
    for (const target of targets) {
      consider(target.value - point[axis], () => ({
        value: target.value,
        from: Math.min(target.from, across),
        to: Math.max(target.to, across),
      }))
    }
  }
  return best as { diff: number; target: SnapTarget } | null
}

const findGapSnap = (
  gaps: GapFinder | undefined,
  axis: Axis,
  delta: Point,
  tolerance: number
): AxisSnap | null =>
  (gaps?.listSnaps(axis, delta) ?? [])
    .map((diff) => Math.round(diff))
    .filter(
      (diff) =>
        Math.abs(diff) <= tolerance && isApproached(diff, diff + delta[axis])
    )
    .reduce<AxisSnap | null>(
      (best, diff) =>
        best && Math.abs(best.diff) <= Math.abs(diff) ? best : { diff },
      null
    )

const nearer = (one: AxisSnap | null, other: AxisSnap | null) =>
  one && other
    ? Math.abs(other.diff) < Math.abs(one.diff)
      ? other
      : one
    : (one ?? other)

export const getSnappedDelta = (
  path: {
    getPoint?(index: number): Point
    iterPoints?(): Generator<Point & { index: number }, void>
  },
  input: {
    activePointIndices: number[]
    mode: DragMode
    pathSnapshot: Map<number, Point>
    magnification: number
    dx: number
    dy: number
    // The only points that a single dragged handle lines up with.
    handleNodeIndices?: number[]
    isSnappingPaused?: boolean
    lockedAxis?: Axis
    targets?: SnapTargets
    guidelines?: GuidelinePlace[]
    gaps?: GapFinder
  }
) => {
  // Nodes are kept in whole units.
  const x = Math.round(input.dx)
  const y = Math.round(input.dy)
  const guides: SnapLine[] = []

  if (
    input.isSnappingPaused ||
    !path.iterPoints ||
    !(
      input.mode === 'point-drag' ||
      input.mode === 'line-segment-drag' ||
      input.mode === 'curve-segment-drag'
    )
  ) {
    return { x, y, guides }
  }

  const { handleNodeIndices } = input
  const isHandle = handleNodeIndices !== undefined
  const movingIndices = new Set(input.activePointIndices)
  const moved = [...movingIndices]
    .map((index) => input.pathSnapshot.get(index) ?? path.getPoint?.(index))
    .filter((point) => point && (isHandle || point.type === 'onCurve'))
    .map((point) => ({ x: point!.x + x, y: point!.y + y }))
  if (moved.length === 0) {
    return { x, y, guides }
  }

  const points = [...path.iterPoints()].filter((point) =>
    isHandle
      ? handleNodeIndices.includes(point.index)
      : point.type === 'onCurve' && !movingIndices.has(point.index)
  )
  const targets = (!isHandle && input.targets) || { x: [], y: [] }
  const tolerance = SNAP_DISTANCE / input.magnification
  const snapOn = (axis: Axis) =>
    input.lockedAxis === axis
      ? null
      : findSnap(
          axis,
          axis === 'x' ? x : y,
          moved,
          points,
          targets[axis],
          tolerance
        )

  let snapX = snapOn('x')
  let snapY = snapOn('y')
  // A handle on top of its node has no direction.
  const isOnNode =
    isHandle &&
    points.some(
      (node) =>
        node.x === (snapX?.target.value ?? moved[0].x) &&
        node.y === (snapY?.target.value ?? moved[0].y)
    )
  if (isOnNode) {
    const isNearerOnX =
      snapX && snapY && Math.abs(snapX.diff) <= Math.abs(snapY.diff)
    if (!isNearerOnX) {
      snapX = null
    }
    if (isNearerOnX || input.lockedAxis) {
      snapY = null
    }
  }
  const onPoints: Record<Axis, AxisSnap | null> = {
    x: snapX && {
      diff: snapX.diff,
      line: {
        x1: snapX.target.value,
        y1: snapX.target.from,
        x2: snapX.target.value,
        y2: snapX.target.to,
      },
    },
    y: snapY && {
      diff: snapY.diff,
      line: {
        x1: snapY.target.from,
        y1: snapY.target.value,
        x2: snapY.target.to,
        y2: snapY.target.value,
      },
    },
  }
  const onGaps = (axis: Axis, delta: Point) =>
    input.lockedAxis === axis
      ? null
      : findGapSnap(input.gaps, axis, delta, tolerance)
  const alignedX = nearer(onPoints.x, onGaps('x', { x, y }))
  const aligned = {
    x: alignedX,
    // The white between slanted strokes changes when they move sideways.
    y: nearer(onPoints.y, onGaps('y', { x: x + (alignedX?.diff ?? 0), y })),
  }
  const onGuides = isHandle
    ? null
    : snapToGuides({
        points: moved,
        guides: input.guidelines ?? [],
        tolerance,
        delta: { x, y },
        lockedAxis: input.lockedAxis,
        aligned,
      })
  return onGuides
    ? {
        x: onGuides.isExact.x ? x + onGuides.x : Math.round(x + onGuides.x),
        y: onGuides.isExact.y ? y + onGuides.y : Math.round(y + onGuides.y),
        guides: onGuides.lines,
      }
    : {
        x: x + (aligned.x?.diff ?? 0),
        y: y + (aligned.y?.diff ?? 0),
        guides: [aligned.x, aligned.y].flatMap((snap) =>
          snap?.line ? [snap.line] : []
        ),
      }
}
