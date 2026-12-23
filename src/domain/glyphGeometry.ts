import type {
  GlyphMetrics,
  GlyphData,
  GlyphLayerData,
  NodeType,
  OffCurvePathNode,
  OnCurveNodeType,
  OnCurvePathNode,
  PathData,
  PathNode,
  PathSegmentType,
} from '@/domain/types'
import { activeLayer } from '@/domain/glyphLayer'
import { translateComponentRef } from '@/domain/componentTransform'

export const createOnCurveNode = (
  id: string,
  x: number,
  y: number,
  segmentType: PathSegmentType = 'line',
  smooth = false
): PathNode => ({
  id,
  x,
  y,
  kind: 'oncurve',
  segmentType,
  smooth,
})

export const createOffCurveNode = (
  id: string,
  x: number,
  y: number
): PathNode => ({
  id,
  x,
  y,
  kind: 'offcurve',
})

export const isOnCurveNode = (
  node: PathNode | undefined
): node is OnCurvePathNode => node?.kind === 'oncurve'

export const isOffCurveNode = (
  node: PathNode | undefined
): node is OffCurvePathNode => node?.kind === 'offcurve'

export const getNodeType = (
  node: PathNode | undefined
): OnCurveNodeType | undefined =>
  isOnCurveNode(node) ? (node.smooth ? 'smooth' : 'corner') : undefined

export const setNodeType = (node: OnCurvePathNode, type: OnCurveNodeType) => {
  node.smooth = type === 'smooth'
}

export const getNodeSegmentType = (
  node: PathNode | undefined
): PathSegmentType | undefined =>
  isOnCurveNode(node) ? (node.segmentType ?? 'line') : undefined

export const setNodeSegmentType = (
  node: OnCurvePathNode,
  segmentType: PathSegmentType
) => {
  node.segmentType = segmentType
}

export const isPathEndpointNode = (path: PathData, nodeId: string) => {
  if (path.closed || path.nodes.length === 0) {
    return false
  }

  return (
    path.nodes[0]?.id === nodeId ||
    path.nodes[path.nodes.length - 1]?.id === nodeId
  )
}

export const getEffectiveNodeType = (
  path: PathData | undefined,
  node: PathNode | undefined
): NodeType | undefined => {
  if (!path || !node) {
    return getNodeType(node)
  }

  if (isOnCurveNode(node) && node.smooth && isPathEndpointNode(path, node.id)) {
    return 'corner'
  }

  return getNodeType(node)
}

export const findPath = (layer: GlyphLayerData, pathId: string) =>
  layer.paths.find((path) => path.id === pathId)

export const findNode = (path: PathData | undefined, nodeId: string) =>
  path?.nodes.find((node) => node.id === nodeId)

export const generateId = (prefix: string) =>
  `${prefix}_${Math.random().toString(36).slice(2, 10)}`

export const lerp = (start: number, end: number, t: number) =>
  start + (end - start) * t

export const getGlyphXBounds = (layer: GlyphLayerData | undefined) => {
  const allNodes = layer?.paths.flatMap((path) => path.nodes) ?? []
  if (allNodes.length === 0) {
    return null
  }

  return {
    xMin: Math.min(...allNodes.map((node) => node.x)),
    xMax: Math.max(...allNodes.map((node) => node.x)),
  }
}

export const translateGlyphHorizontally = (
  layer: GlyphLayerData | undefined,
  deltaX: number
) => {
  if (!layer || deltaX === 0) {
    return
  }

  for (const path of layer.paths) {
    for (const node of path.nodes) {
      node.x = Math.round(node.x + deltaX)
    }
  }

  for (const componentRef of layer.componentRefs) {
    translateComponentRef(componentRef, deltaX)
  }

  for (const anchor of layer.anchors ?? []) {
    anchor.x = Math.round(anchor.x + deltaX)
  }

  for (const guideline of layer.guidelines ?? []) {
    guideline.x = Math.round(guideline.x + deltaX)
  }
}

// The stored side bearings are from the last edit that moved nodes, but only
// they count components.
export const getLayerMetrics = (layer: GlyphLayerData): GlyphMetrics => {
  const { metrics } = layer
  const bounds = layer.componentRefs?.length ? null : getGlyphXBounds(layer)
  return bounds
    ? {
        ...metrics,
        lsb: Math.round(bounds.xMin),
        rsb: Math.round(metrics.width - bounds.xMax),
      }
    : metrics
}

export const recomputeGlyphSidebearings = (
  layer: GlyphLayerData | undefined
) => {
  if (!layer) {
    return
  }

  // The outlines alone do not tell how wide a glyph with components is.
  const bounds = layer.componentRefs?.length ? null : getGlyphXBounds(layer)
  if (!bounds) {
    return
  }

  layer.metrics.lsb = Math.round(bounds.xMin)
  layer.metrics.rsb = Math.round(layer.metrics.width - bounds.xMax)
}

// Each point names the segment that ends in it, which now begins there.
export const reverseNodes = (nodes: PathNode[], closed: boolean) => {
  const knots = nodes.filter(isOnCurveNode)
  const typeAfter = new Map(
    knots.map((node, index) => {
      const next = knots[index + 1] ?? (closed ? knots[0] : undefined)
      return [node, next?.segmentType ?? 'line'] as const
    })
  )
  return nodes.toReversed().map((node) => {
    const segmentType = isOnCurveNode(node) ? typeAfter.get(node) : undefined
    return segmentType && segmentType !== getNodeSegmentType(node)
      ? { ...node, segmentType }
      : node
  }) as PathNode[]
}

export const orientOpenPathNodesForConnection = (
  path: PathData,
  endpointNodeId: string,
  placeEndpointAt: 'start' | 'end'
) => {
  const nodes = [...path.nodes]
  if (nodes.length === 0) {
    return nodes
  }

  const isStart = nodes[0]?.id === endpointNodeId
  const isEnd = nodes[nodes.length - 1]?.id === endpointNodeId
  if (!isStart && !isEnd) {
    return nodes
  }

  if (
    (placeEndpointAt === 'end' && isEnd) ||
    (placeEndpointAt === 'start' && isStart)
  ) {
    return nodes
  }

  return reverseNodes(nodes, false)
}

export const wouldCreateComponentCycle = (
  glyphMap: Record<string, GlyphData>,
  hostGlyphId: string,
  componentGlyphId: string,
  depth = 0
): boolean => {
  if (hostGlyphId === componentGlyphId || depth > 16) {
    return true
  }

  const componentGlyph = glyphMap[componentGlyphId]
  if (!componentGlyph) {
    return false
  }

  return activeLayer(componentGlyph).componentRefs.some((componentRef) =>
    wouldCreateComponentCycle(
      glyphMap,
      hostGlyphId,
      componentRef.glyphId,
      depth + 1
    )
  )
}
