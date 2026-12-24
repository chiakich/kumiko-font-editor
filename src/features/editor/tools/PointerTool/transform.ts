import type { Point, SceneModel } from '@/sceneView/SceneView'

export type TransformHandleId =
  | 'nw'
  | 'n'
  | 'ne'
  | 'e'
  | 'se'
  | 's'
  | 'sw'
  | 'w'

export interface SelectionTransformBounds {
  xMin: number
  yMin: number
  xMax: number
  yMax: number
  handles: Array<{
    id: TransformHandleId
    x: number
    y: number
  }>
}

export const buildSelectionTransformBounds = (
  path: { getPoint?(index: number): Point } | undefined,
  selectedPointIndices: number[]
): SelectionTransformBounds | undefined => {
  if (!path?.getPoint || selectedPointIndices.length < 2) {
    return undefined
  }

  const points = selectedPointIndices
    .map((index) => path.getPoint?.(index))
    .filter((point): point is Point => Boolean(point))
  if (points.length < 2) {
    return undefined
  }

  const xMin = Math.min(...points.map((point) => point.x))
  const yMin = Math.min(...points.map((point) => point.y))
  const xMax = Math.max(...points.map((point) => point.x))
  const yMax = Math.max(...points.map((point) => point.y))
  if (xMax === xMin && yMax === yMin) {
    return undefined
  }

  const centerX = xMin + (xMax - xMin) / 2
  const centerY = yMin + (yMax - yMin) / 2

  return {
    xMin,
    yMin,
    xMax,
    yMax,
    handles: [
      { id: 'nw', x: xMin, y: yMax },
      { id: 'n', x: centerX, y: yMax },
      { id: 'ne', x: xMax, y: yMax },
      { id: 'e', x: xMax, y: centerY },
      { id: 'se', x: xMax, y: yMin },
      { id: 's', x: centerX, y: yMin },
      { id: 'sw', x: xMin, y: yMin },
      { id: 'w', x: xMin, y: centerY },
    ],
  }
}

export const getTransformHandleAtPoint = (
  point: { x: number; y: number },
  bounds: SceneModel['selectionTransformBounds'],
  magnification: number,
  margin = 7
) => {
  if (!bounds) {
    return undefined
  }

  const reach = margin / magnification
  // The middle of a small box is left to moving it.
  const isInside =
    point.x > bounds.xMin &&
    point.x < bounds.xMax &&
    point.y > bounds.yMin &&
    point.y < bounds.yMax
  const reachX = isInside
    ? Math.min(reach, (bounds.xMax - bounds.xMin) / 4)
    : reach
  const reachY = isInside
    ? Math.min(reach, (bounds.yMax - bounds.yMin) / 4)
    : reach
  for (const handle of bounds.handles) {
    if (
      Math.abs(point.x - handle.x) <= reachX &&
      Math.abs(point.y - handle.y) <= reachY
    ) {
      return handle.id
    }
  }
  return undefined
}

export const getTransformCursor = (handle: TransformHandleId) => {
  if (handle === 'n' || handle === 's') return 'ns-resize'
  if (handle === 'e' || handle === 'w') return 'ew-resize'
  if (handle === 'nw' || handle === 'se') return 'nwse-resize'
  return 'nesw-resize'
}

export const getTransformScaleUpdate = (input: {
  activePointIndices: number[]
  altKey: boolean
  isProportional?: boolean
  bounds: { xMin: number; yMin: number; xMax: number; yMax: number }
  currentPoint: { x: number; y: number }
  handle: TransformHandleId
  pathSnapshot: Map<number, Point>
}) => {
  const fixed = getTransformFixedPoint(input.bounds, input.handle)
  const moving = getTransformMovingPoint(input.bounds, input.handle)
  const origin = input.altKey
    ? {
        x: input.bounds.xMin + (input.bounds.xMax - input.bounds.xMin) / 2,
        y: input.bounds.yMin + (input.bounds.yMax - input.bounds.yMin) / 2,
      }
    : fixed

  // A box without width or height has no scale of its own on that axis.
  const usesX = /[ew]/.test(input.handle) && moving.x !== origin.x
  const usesY = /[ns]/.test(input.handle) && moving.y !== origin.y
  const scaleOf = (ratio: number) =>
    Math.abs(ratio) < 0.02 ? Math.sign(ratio || 1) * 0.02 : ratio
  let scaleX = usesX
    ? scaleOf((input.currentPoint.x - origin.x) / (moving.x - origin.x))
    : 1
  let scaleY = usesY
    ? scaleOf((input.currentPoint.y - origin.y) / (moving.y - origin.y))
    : 1

  if (input.isProportional && (usesX || usesY)) {
    const scale = Math.max(
      usesX ? Math.abs(scaleX) : 0,
      usesY ? Math.abs(scaleY) : 0
    )
    scaleX = scaleX < 0 ? -scale : scale
    scaleY = scaleY < 0 ? -scale : scale
  }

  return input.activePointIndices.flatMap((index) => {
    const snapshot = input.pathSnapshot.get(index)
    if (!snapshot) {
      return []
    }
    return [
      {
        index,
        x: origin.x + (snapshot.x - origin.x) * scaleX,
        y: origin.y + (snapshot.y - origin.y) * scaleY,
      },
    ]
  })
}

const getTransformFixedPoint = (
  bounds: { xMin: number; yMin: number; xMax: number; yMax: number },
  handle: TransformHandleId
) => {
  const centerX = bounds.xMin + (bounds.xMax - bounds.xMin) / 2
  const centerY = bounds.yMin + (bounds.yMax - bounds.yMin) / 2
  return {
    x: handle.includes('e')
      ? bounds.xMin
      : handle.includes('w')
        ? bounds.xMax
        : centerX,
    y: handle.includes('n')
      ? bounds.yMin
      : handle.includes('s')
        ? bounds.yMax
        : centerY,
  }
}

const getTransformMovingPoint = (
  bounds: { xMin: number; yMin: number; xMax: number; yMax: number },
  handle: TransformHandleId
) => {
  const centerX = bounds.xMin + (bounds.xMax - bounds.xMin) / 2
  const centerY = bounds.yMin + (bounds.yMax - bounds.yMin) / 2
  return {
    x: handle.includes('e')
      ? bounds.xMax
      : handle.includes('w')
        ? bounds.xMin
        : centerX,
    y: handle.includes('n')
      ? bounds.yMax
      : handle.includes('s')
        ? bounds.yMin
        : centerY,
  }
}
