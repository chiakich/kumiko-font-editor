import type { PathData } from '@/domain'

export type TransformField = 'x' | 'y' | 'width' | 'height'
export interface TransformOrigin {
  x: 'left' | 'center' | 'right'
  y: 'top' | 'middle' | 'bottom'
}
export type AlignTarget =
  | 'left'
  | 'centerX'
  | 'right'
  | 'top'
  | 'middleY'
  | 'bottom'

export interface SelectionNode {
  pathId: string
  nodeId: string
  x: number
  y: number
}

export interface SelectionBounds {
  xMin: number
  yMin: number
  xMax: number
  yMax: number
  width: number
  height: number
}

export interface NodePositionUpdate {
  pathId: string
  nodeId: string
  newPos: { x: number; y: number }
}

const parseSelectionKey = (selectionKey: string) => {
  const [pathId, nodeId] = selectionKey.split(':')
  return pathId && nodeId ? { pathId, nodeId } : null
}

export const getSelectedNodes = (
  paths: PathData[],
  selectedNodeIds: string[]
): SelectionNode[] => {
  const nodes: SelectionNode[] = []

  for (const selectionKey of selectedNodeIds) {
    const parsed = parseSelectionKey(selectionKey)
    if (!parsed) {
      continue
    }

    const path = paths.find((candidate) => candidate.id === parsed.pathId)
    const node = path?.nodes.find((candidate) => candidate.id === parsed.nodeId)
    if (!node) {
      continue
    }

    nodes.push({
      pathId: parsed.pathId,
      nodeId: parsed.nodeId,
      x: node.x,
      y: node.y,
    })
  }

  return nodes
}

export const getAllNodes = (paths: PathData[]): SelectionNode[] =>
  paths.flatMap((path) =>
    path.nodes.map((node) => ({
      pathId: path.id,
      nodeId: node.id,
      x: node.x,
      y: node.y,
    }))
  )

export const getSelectionBounds = (
  nodes: SelectionNode[]
): SelectionBounds | null => {
  if (nodes.length === 0) {
    return null
  }

  const xMin = Math.min(...nodes.map((node) => node.x))
  const yMin = Math.min(...nodes.map((node) => node.y))
  const xMax = Math.max(...nodes.map((node) => node.x))
  const yMax = Math.max(...nodes.map((node) => node.y))

  return {
    xMin,
    yMin,
    xMax,
    yMax,
    width: xMax - xMin,
    height: yMax - yMin,
  }
}

export const formatTransformNumber = (value: number | undefined) =>
  Number.isFinite(value) ? String(Math.round(value ?? 0)) : '0'

export const parseTransformNumber = (value: string) => {
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : 0
}

export const buildTranslatedUpdates = (
  nodes: SelectionNode[],
  deltaX: number,
  deltaY: number
): NodePositionUpdate[] =>
  nodes.map((node) => ({
    pathId: node.pathId,
    nodeId: node.nodeId,
    newPos: {
      x: node.x + deltaX,
      y: node.y + deltaY,
    },
  }))

export const buildScaledUpdates = (
  nodes: SelectionNode[],
  bounds: SelectionBounds,
  scaleX: number,
  scaleY: number,
  origin: TransformOrigin = { x: 'center', y: 'middle' }
): NodePositionUpdate[] => {
  const { x: originX, y: originY } = getOriginPoint(bounds, origin)

  return nodes.map((node) => ({
    pathId: node.pathId,
    nodeId: node.nodeId,
    newPos: {
      x: originX + (node.x - originX) * scaleX,
      y: originY + (node.y - originY) * scaleY,
    },
  }))
}

export const buildMirrorUpdates = (
  nodes: SelectionNode[],
  bounds: SelectionBounds,
  axis: 'x' | 'y',
  origin: TransformOrigin = { x: 'center', y: 'middle' }
): NodePositionUpdate[] =>
  buildScaledUpdates(
    nodes,
    bounds,
    axis === 'x' ? -1 : 1,
    axis === 'y' ? -1 : 1,
    origin
  )

export const buildRotatedUpdates = (
  nodes: SelectionNode[],
  bounds: SelectionBounds,
  degrees: number,
  origin: TransformOrigin = { x: 'center', y: 'middle' }
): NodePositionUpdate[] => {
  // Positive UI rotation follows visual clockwise direction in the glyph editor.
  const angle = (-degrees * Math.PI) / 180
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const { x: originX, y: originY } = getOriginPoint(bounds, origin)

  return nodes.map((node) => {
    const dx = node.x - originX
    const dy = node.y - originY

    return {
      pathId: node.pathId,
      nodeId: node.nodeId,
      newPos: {
        x: originX + dx * cos - dy * sin,
        y: originY + dx * sin + dy * cos,
      },
    }
  })
}

export const buildSkewedUpdates = (
  nodes: SelectionNode[],
  bounds: SelectionBounds,
  skewXDegrees: number,
  skewYDegrees: number,
  origin: TransformOrigin = { x: 'center', y: 'middle' }
): NodePositionUpdate[] => {
  const skewX = Math.tan((skewXDegrees * Math.PI) / 180)
  const skewY = Math.tan((skewYDegrees * Math.PI) / 180)
  const { x: originX, y: originY } = getOriginPoint(bounds, origin)

  return nodes.map((node) => {
    const dx = node.x - originX
    const dy = node.y - originY

    return {
      pathId: node.pathId,
      nodeId: node.nodeId,
      newPos: {
        x: originX + dx + skewX * dy,
        y: originY + dy + skewY * dx,
      },
    }
  })
}

const getAlignPlace = (
  { xMin, yMin, xMax, yMax, width, height }: SelectionBounds,
  target: AlignTarget
): { x?: number; y?: number } =>
  ({
    left: { x: xMin },
    centerX: { x: xMin + width / 2 },
    right: { x: xMax },
    top: { y: yMax },
    middleY: { y: yMin + height / 2 },
    bottom: { y: yMin },
  })[target]

// Moves each point to the edge or the middle. Paths of `wholePathIds` keep
// their shape, and their box goes there.
export const buildAlignUpdates = (
  nodes: SelectionNode[],
  bounds: SelectionBounds,
  target: AlignTarget,
  wholePathIds: ReadonlySet<string> = new Set()
): NodePositionUpdate[] => {
  const place = getAlignPlace(bounds, target)
  const points = nodes.filter(({ pathId }) => !wholePathIds.has(pathId))
  return [
    ...points.map(({ pathId, nodeId, x, y }) => ({
      pathId,
      nodeId,
      newPos: { x, y, ...place },
    })),
    ...[...wholePathIds].flatMap((id) => {
      const own = nodes.filter(({ pathId }) => pathId === id)
      const box = getSelectionBounds(own)
      if (!box) return []
      const from = getAlignPlace(box, target)
      return buildTranslatedUpdates(
        own,
        (place.x ?? 0) - (from.x ?? 0),
        (place.y ?? 0) - (from.y ?? 0)
      )
    }),
  ]
}

export const buildFieldCommitUpdates = (
  field: TransformField,
  value: string,
  nodes: SelectionNode[],
  bounds: SelectionBounds,
  origin: TransformOrigin = { x: 'center', y: 'middle' }
): NodePositionUpdate[] => {
  const nextValue = parseTransformNumber(value)

  if (field === 'x') {
    return buildTranslatedUpdates(nodes, nextValue - bounds.xMin, 0)
  }

  if (field === 'y') {
    return buildTranslatedUpdates(nodes, 0, nextValue - bounds.yMin)
  }

  if (field === 'width' && bounds.width !== 0 && nextValue > 0) {
    return buildScaledUpdates(
      nodes,
      bounds,
      nextValue / bounds.width,
      1,
      origin
    )
  }

  if (field === 'height' && bounds.height !== 0 && nextValue > 0) {
    return buildScaledUpdates(
      nodes,
      bounds,
      1,
      nextValue / bounds.height,
      origin
    )
  }

  return []
}

export const getOriginPoint = (
  bounds: SelectionBounds,
  origin: TransformOrigin
) => ({
  x:
    origin.x === 'left'
      ? bounds.xMin
      : origin.x === 'right'
        ? bounds.xMax
        : bounds.xMin + bounds.width / 2,
  y:
    origin.y === 'bottom'
      ? bounds.yMin
      : origin.y === 'top'
        ? bounds.yMax
        : bounds.yMin + bounds.height / 2,
})
