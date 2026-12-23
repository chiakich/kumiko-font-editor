import { getNodeSegmentType, isOffCurveNode, type PathData } from '@/domain'
import type { Rect } from '@/lib/components/componentAssembly'

export interface Point {
  x: number
  y: number
}

// A point as a weighted sum of nodes, so constraints stay linear.
export interface Anchor extends Point {
  nodes: number[]
  weights: number[]
}

export interface Edge {
  path: number
  segment: number
  from: Anchor
  to: Anchor
  length: number
  // Unit normal that points out of the ink.
  normal: Point
}

export interface Segment {
  path: number
  controls: Anchor[]
  length: number
  isDetail: boolean
}

export interface Span {
  edge: Edge
  start: Anchor
  end: Anchor
  size: number
}

export interface Outline {
  nodeCount: number
  points: Point[]
  segments: Segment[]
  edges: Edge[]
  bounds: Rect
}

export const EPSILON = 1e-6

const mix = (a: Anchor, b: Anchor, t: number): Anchor => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
  nodes: [...a.nodes, ...b.nodes],
  weights: [
    ...a.weights.map((weight) => weight * (1 - t)),
    ...b.weights.map((weight) => weight * t),
  ],
})

const evaluate = (controls: Anchor[], t: number): Anchor => {
  let points = controls
  while (points.length > 1) {
    points = points
      .slice(1)
      .map((point, index) => mix(points[index]!, point, t))
  }
  const [point] = points
  const byNode = new Map<number, number>()
  point!.nodes.forEach((node, index) =>
    byNode.set(node, (byNode.get(node) ?? 0) + point!.weights[index]!)
  )
  return {
    x: point!.x,
    y: point!.y,
    nodes: [...byNode.keys()],
    weights: [...byNode.values()],
  }
}

export const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y)

export const splitSegments = (
  path: PathData,
  firstNode: number
): Anchor[][] => {
  const count = path.nodes.length
  const anchors = path.nodes.map(
    ({ x, y }, index): Anchor => ({
      x,
      y,
      nodes: [firstNode + index],
      weights: [1],
    })
  )
  const firstOn = path.nodes.findIndex((node) => !isOffCurveNode(node))
  // A TrueType contour may have no on-curve node at all.
  let from =
    firstOn >= 0
      ? anchors[firstOn]!
      : mix(anchors[count - 1]!, anchors[0]!, 0.5)
  const segments: Anchor[][] = []
  let handles: Anchor[] = []
  const close = (to: Anchor, isQuadratic: boolean) => {
    if (!isQuadratic) {
      segments.push([from, ...handles, to])
      from = to
    } else {
      handles.forEach((handle, index) => {
        const next = handles[index + 1]
        const end = next ? mix(handle, next, 0.5) : to
        segments.push([from, handle, end])
        from = end
      })
    }
    handles = []
  }
  const start = from
  for (let step = 1; step <= count; step += 1) {
    const index = (Math.max(firstOn, -1) + step + count) % count
    const node = path.nodes[index]!
    if (isOffCurveNode(node)) {
      handles.push(anchors[index]!)
    } else {
      close(
        anchors[index]!,
        handles.length > 0 && getNodeSegmentType(node) === 'quadratic'
      )
    }
  }
  if (handles.length > 0) {
    close(start, true)
  }
  return segments.filter(
    (controls) =>
      controls.length > 2 || distance(controls[0]!, controls[1]!) > EPSILON
  )
}

const LINE_STEP_SHARE = 0.03

const MAX_LINE_STEPS = 16

const CURVE_STEPS = 6

export const readOutline = (paths: PathData[]): Outline => {
  const points = paths.flatMap((path) => path.nodes)
  const size = Math.max(
    1,
    ...(['x', 'y'] as const).map(
      (axis) =>
        points.reduce((max, point) => Math.max(max, point[axis]), -Infinity) -
        points.reduce((min, point) => Math.min(min, point[axis]), Infinity)
    )
  )
  const segments: Segment[] = []
  const edges: Edge[] = []
  let firstNode = 0
  paths.forEach((path, pathIndex) => {
    for (const controls of splitSegments(path, firstNode)) {
      const steps =
        controls.length > 2
          ? CURVE_STEPS
          : Math.min(
              MAX_LINE_STEPS,
              Math.max(
                2,
                Math.ceil(
                  distance(controls[0]!, controls[1]!) /
                    (size * LINE_STEP_SHARE)
                )
              )
            )
      let from = controls[0]!
      let length = 0
      for (let step = 1; step <= steps; step += 1) {
        const to = evaluate(controls, step / steps)
        const edgeLength = distance(from, to)
        if (edgeLength > EPSILON) {
          edges.push({
            path: pathIndex,
            segment: segments.length,
            from,
            to,
            length: edgeLength,
            normal: {
              x: (to.y - from.y) / edgeLength,
              y: (from.x - to.x) / edgeLength,
            },
          })
          length += edgeLength
          from = to
        }
      }
      segments.push({ path: pathIndex, controls, length, isDetail: false })
    }
    firstNode += path.nodes.length
  })
  const bounds: Rect = {
    xMin: Infinity,
    yMin: Infinity,
    xMax: -Infinity,
    yMax: -Infinity,
  }
  let doubleArea = 0
  for (const { from, to } of edges) {
    doubleArea += from.x * to.y - to.x * from.y
    bounds.xMin = Math.min(bounds.xMin, to.x)
    bounds.xMax = Math.max(bounds.xMax, to.x)
    bounds.yMin = Math.min(bounds.yMin, to.y)
    bounds.yMax = Math.max(bounds.yMax, to.y)
  }
  if (doubleArea < 0) {
    for (const edge of edges) {
      edge.normal = { x: -edge.normal.x, y: -edge.normal.y }
    }
  }
  return { nodeCount: firstNode, points, segments, edges, bounds }
}

// Cosine between the two faces of one stroke or one counter.
const FACING = -0.8

// First facing edge that a ray from the middle of an edge meets.
export const castRay = (
  edges: Edge[],
  edge: Edge,
  side: 1 | -1
): Span | null => {
  const start = mix(edge.from, edge.to, 0.5)
  const direction = { x: edge.normal.x * side, y: edge.normal.y * side }
  const hits: Array<{ size: number; edge: Edge; at: number }> = []
  for (const other of edges) {
    if (other === edge) {
      continue
    }
    const span = { x: other.to.x - other.from.x, y: other.to.y - other.from.y }
    const cross = direction.x * span.y - direction.y * span.x
    if (Math.abs(cross) < EPSILON) {
      continue
    }
    const offset = { x: other.from.x - start.x, y: other.from.y - start.y }
    const size = (offset.x * span.y - offset.y * span.x) / cross
    const at = (offset.x * direction.y - offset.y * direction.x) / cross
    if (size > 0.01 && at >= 0 && at < 1) {
      hits.push({ size, edge: other, at })
    }
  }
  hits.sort((left, right) => left.size - right.size)
  // Strokes may overlap as separate contours, so count how deep the ink is.
  let depth = side < 0 ? 1 : 0
  for (const hit of hits) {
    const isLeaving =
      hit.edge.normal.x * direction.x + hit.edge.normal.y * direction.y > 0
    depth += isLeaving ? -1 : 1
    if (depth < 0) {
      return null
    }
    if (side < 0 ? depth === 0 : depth === 1) {
      const facing =
        hit.edge.normal.x * edge.normal.x + hit.edge.normal.y * edge.normal.y
      return facing <= FACING
        ? {
            edge,
            start,
            end: mix(hit.edge.from, hit.edge.to, hit.at),
            size: hit.size,
          }
        : null
    }
  }
  return null
}

export const placeAnchor = (anchor: Anchor, positions: Point[]): Point => {
  let x = 0
  let y = 0
  anchor.nodes.forEach((node, index) => {
    x += positions[node]!.x * anchor.weights[index]!
    y += positions[node]!.y * anchor.weights[index]!
  })
  return { x, y }
}

export const directionOf = (from: Point, to: Point): Point | null => {
  const length = distance(from, to)
  return length > EPSILON
    ? { x: (to.x - from.x) / length, y: (to.y - from.y) / length }
    : null
}

export const faceNormal = (edge: Edge, base: Point[]): Point => {
  const direction = directionOf(
    placeAnchor(edge.from, base),
    placeAnchor(edge.to, base)
  )
  if (!direction) {
    return edge.normal
  }
  const isRight =
    edge.normal.x * (edge.to.y - edge.from.y) -
      edge.normal.y * (edge.to.x - edge.from.x) >
    0
  return isRight
    ? { x: direction.y, y: -direction.x }
    : { x: -direction.y, y: direction.x }
}

// Zero where there is no ink.
export const windingAt = (
  edges: Array<{ from: Point; to: Point }>,
  { x, y }: Point
) => {
  let winding = 0
  for (const { from, to } of edges) {
    if (
      from.y > y !== to.y > y &&
      from.x + ((y - from.y) * (to.x - from.x)) / (to.y - from.y) > x
    ) {
      winding += to.y > from.y ? 1 : -1
    }
  }
  return winding
}

export const AXIS_ALIGNED = 0.9
