// Resizes a part while its strokes keep their drawn weight. Every node stays,
// so the outline structure is the same before and after.

import { getNodeSegmentType, isOffCurveNode, type PathData } from '@/domain'
import type { Rect } from '@/lib/components/componentAssembly'

export interface StemWidths {
  // Thickness of vertical strokes, measured along x, and of horizontal ones.
  x: number
  y: number
}

export type PartScalingIssue =
  | 'empty'
  | 'invalidBox'
  | 'openPath'
  | 'noStems'
  | 'tooSmall'
  | 'extremeRatio'
  | 'crossing'
  | 'flippedContour'
  | 'collapsedCounter'
  | 'unevenStems'
  | 'thinnedStems'
  | 'distortedDetails'

export interface PartScalingOptions {
  // Weight to end up with. Defaults to the weight the part is drawn with.
  targetStems?: Partial<StemWidths>
  round?: boolean
}

export interface PartScalingResult {
  paths: PathData[]
  isTrusted: boolean
  issues: PartScalingIssue[]
  scale: { x: number; y: number }
  sourceStems: StemWidths | null
  // Share of the stroke edges whose thickness is off by more than a sixth.
  unevenShare: number
  // Share of the terminals and corners that lost their shape.
  distortedShare: number
  // Smallest counter after scaling, relative to an even spread. 1 when none.
  narrowestCounter: number
}

interface Point {
  x: number
  y: number
}

// A point as a weighted sum of nodes, so constraints stay linear.
interface Anchor extends Point {
  nodes: number[]
  weights: number[]
}

interface Edge {
  path: number
  segment: number
  from: Anchor
  to: Anchor
  length: number
  // Unit normal that points out of the ink.
  normal: Point
}

interface Segment {
  path: number
  controls: Anchor[]
  length: number
  isDetail: boolean
}

interface Span {
  edge: Edge
  start: Anchor
  end: Anchor
  size: number
}

interface Outline {
  nodeCount: number
  points: Point[]
  segments: Segment[]
  edges: Edge[]
  bounds: Rect
}

const EPSILON = 1e-6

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

const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y)

const splitSegments = (path: PathData, firstNode: number): Anchor[][] => {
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

const readOutline = (paths: PathData[]): Outline => {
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
const castRay = (edges: Edge[], edge: Edge, side: 1 | -1): Span | null => {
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

const weightedMedian = (items: Array<{ value: number; weight: number }>) => {
  const sorted = [...items].sort((left, right) => left.value - right.value)
  const half = sorted.reduce((sum, { weight }) => sum + weight, 0) / 2
  let sum = 0
  for (const { value, weight } of sorted) {
    sum += weight
    if (sum >= half) {
      return value
    }
  }
  return null
}

const AXIS_ALIGNED = 0.9
// Past this the shorter side of a stroke was taken for its thickness.
const MAX_STEM_CONTRAST = 4.5
const MAX_STEM_VARIATION = 1.9

const stemWidthsOf = (inkSpans: Span[]): StemWidths | null => {
  const medianOf = (spans: Span[]) =>
    weightedMedian(
      spans.map(({ size, edge }) => ({ value: size, weight: edge.length }))
    )
  const overall = medianOf(inkSpans)
  if (!overall) {
    return null
  }
  let x =
    medianOf(
      inkSpans.filter(({ edge }) => Math.abs(edge.normal.x) >= AXIS_ALIGNED)
    ) ?? overall
  let y =
    medianOf(
      inkSpans.filter(({ edge }) => Math.abs(edge.normal.y) >= AXIS_ALIGNED)
    ) ?? overall
  if (x > y * MAX_STEM_CONTRAST) {
    x = overall > y * MAX_STEM_CONTRAST ? y : overall
  } else if (y > x * MAX_STEM_CONTRAST) {
    y = overall > x * MAX_STEM_CONTRAST ? x : overall
  }
  return { x, y }
}

const blendByDirection = (normal: Point, x: number, y: number) =>
  normal.x * normal.x * x + normal.y * normal.y * y

const isStem = ({ size, edge }: Span, stems: StemWidths) =>
  size <= MAX_STEM_VARIATION * blendByDirection(edge.normal, stems.x, stems.y)

export const measureStemWidths = (paths: PathData[]): StemWidths | null => {
  const { edges } = readOutline(paths.filter((path) => path.closed))
  return stemWidthsOf(edges.flatMap((edge) => castRay(edges, edge, -1) ?? []))
}

const MAX_DETAIL_RUN = 4
const MAX_DETAIL_EDGE = 2

// Terminals and corners: short runs of outline that no stroke edge faces.
const markDetails = (
  { segments }: Outline,
  stemSpans: Span[],
  stemSize: number
) => {
  const paired = new Float64Array(segments.length)
  for (const { edge } of stemSpans) {
    paired[edge.segment]! += edge.length
  }
  const isLoose = segments.map(
    (segment, index) =>
      segment.length <= stemSize * MAX_DETAIL_EDGE &&
      paired[index]! < segment.length / 2
  )
  let first = 0
  while (first < segments.length) {
    let end = first
    while (
      end < segments.length &&
      segments[end]!.path === segments[first]!.path
    ) {
      end += 1
    }
    const count = end - first
    const loose = (index: number) => isLoose[first + ((index + count) % count)]
    for (let index = 0; index < count; index += 1) {
      if (!loose(index) || (loose(index - 1) && index > 0)) {
        continue
      }
      let runStart = index
      while (loose(runStart - 1) && index - runStart < count) {
        runStart -= 1
      }
      let runEnd = index
      let length = 0
      while (loose(runEnd) && runEnd - runStart < count) {
        length += segments[first + ((runEnd + count) % count)]!.length
        runEnd += 1
      }
      if (length <= stemSize * MAX_DETAIL_RUN) {
        for (let at = runStart; at < runEnd; at += 1) {
          segments[first + ((at + count) % count)]!.isDetail = true
        }
      }
    }
    first = end
  }
}

class LeastSquares {
  private readonly size: number
  private readonly matrix: Float64Array
  private readonly right: Float64Array

  constructor(size: number) {
    this.size = size
    this.matrix = new Float64Array(size * size)
    this.right = new Float64Array(size)
  }

  add(columns: number[], factors: number[], target: number, weight: number) {
    for (let row = 0; row < columns.length; row += 1) {
      const scaled = factors[row]! * weight
      const offset = columns[row]! * this.size
      this.right[columns[row]!]! += scaled * target
      for (let column = 0; column < columns.length; column += 1) {
        this.matrix[offset + columns[column]!]! += scaled * factors[column]!
      }
    }
  }

  // Cholesky, skipping the zeros left of each row's first entry.
  solve() {
    const { size, matrix, right } = this
    const first = new Int32Array(size)
    for (let row = 0; row < size; row += 1) {
      let column = 0
      while (column < row && matrix[row * size + column] === 0) {
        column += 1
      }
      first[row] = column
      for (; column <= row; column += 1) {
        let sum = matrix[row * size + column]!
        for (
          let inner = Math.max(first[row]!, first[column]!);
          inner < column;
          inner += 1
        ) {
          sum -= matrix[row * size + inner]! * matrix[column * size + inner]!
        }
        matrix[row * size + column] =
          column === row
            ? Math.sqrt(Math.max(sum, 1e-12))
            : sum / matrix[column * size + column]!
      }
    }
    const result = Float64Array.from(right)
    for (let row = 0; row < size; row += 1) {
      let sum = result[row]!
      for (let column = first[row]!; column < row; column += 1) {
        sum -= matrix[row * size + column]! * result[column]!
      }
      result[row] = sum / matrix[row * size + row]!
    }
    for (let row = size - 1; row >= 0; row -= 1) {
      const value = result[row]! / matrix[row * size + row]!
      result[row] = value
      for (let column = first[row]!; column < row; column += 1) {
        result[column]! -= matrix[row * size + column]! * value
      }
    }
    return result
  }
}

const placeAnchor = (anchor: Anchor, positions: Point[]): Point => {
  let x = 0
  let y = 0
  anchor.nodes.forEach((node, index) => {
    x += positions[node]!.x * anchor.weights[index]!
    y += positions[node]!.y * anchor.weights[index]!
  })
  return { x, y }
}

const COVERAGE_STEPS = 400
// Counters give way first; past this share of a plain scale the strokes do.
const MIN_COUNTER_SLOPE = 0.4

interface AxisWarp {
  at: (value: number) => number
  // Below one when the strokes had to get thinner to leave counters open.
  stemShare: number
}

// Keeps the slope at one across strokes and spreads the rest over counters. It
// only ever stretches, so it cannot make outlines cross.
const buildAxisWarp = (
  axis: 'x' | 'y',
  stemSpans: Span[],
  source: { min: number; max: number },
  target: { min: number; max: number },
  stemFactor: number,
  stemSize: number
): AxisWarp => {
  const size = source.max - source.min
  const step = size / COVERAGE_STEPS
  const coverage = new Float64Array(COVERAGE_STEPS)
  for (const { edge, start, end } of stemSpans) {
    if (Math.abs(edge.normal[axis]) < AXIS_ALIGNED) {
      continue
    }
    const from = (Math.min(start[axis], end[axis]) - source.min) / step
    const to = (Math.max(start[axis], end[axis]) - source.min) / step
    for (
      let index = Math.max(0, Math.round(from));
      index < Math.min(COVERAGE_STEPS, Math.round(to));
      index += 1
    ) {
      // Both faces of a stroke count.
      coverage[index]! += edge.length / 2
    }
  }
  const shares = Array.from(coverage, (length) =>
    Math.min(1, Math.max(0, length / stemSize - 0.5))
  )
  const stemUnits = shares.reduce((sum, share) => sum + share * step, 0)
  const counterUnits = Math.max(EPSILON, size - stemUnits)
  const targetSize = target.max - target.min
  const minSlope = (MIN_COUNTER_SLOPE * targetSize) / size
  let slope = (targetSize - stemUnits * stemFactor) / counterUnits
  let stemShare = 1
  if (slope < minSlope && stemUnits > EPSILON) {
    slope = minSlope
    stemShare = (targetSize - slope * counterUnits) / (stemUnits * stemFactor)
  }
  const positions = [target.min]
  for (const share of shares) {
    positions.push(
      positions.at(-1)! +
        step * (slope + share * (stemFactor * stemShare - slope))
    )
  }
  return {
    stemShare,
    at: (value) => {
      const place = Math.min(
        COVERAGE_STEPS,
        Math.max(0, (value - source.min) / step)
      )
      const index = Math.min(COVERAGE_STEPS - 1, Math.floor(place))
      const from = positions[index]!
      // Handles may lie outside the drawn bounds.
      const outside = value - source.min - place * step
      return (
        from +
        (positions[index + 1]! - from) * (place - index) +
        outside * slope
      )
    },
  }
}

const WEIGHTS = {
  box: 2000,
  stem: 40,
  gap: 1,
  shape: 1,
  detail: 12,
  direction: 60,
}

const SMOOTH_TURN = 0.1

const directionOf = (from: Point, to: Point): Point | null => {
  const length = distance(from, to)
  return length > EPSILON
    ? { x: (to.x - from.x) / length, y: (to.y - from.y) / length }
    : null
}

const faceNormal = (edge: Edge, base: Point[]): Point => {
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

const angleOf = (from: Point, to: Point) =>
  Math.atan2(to.y - from.y, to.x - from.x)

// How far the end of a stroke turns when its box changes proportion.
const turnBetween = (from: Anchor, to: Anchor, base: Point[]) => {
  const turn =
    angleOf(placeAnchor(from, base), placeAnchor(to, base)) - angleOf(from, to)
  return Math.atan2(Math.sin(turn), Math.cos(turn))
}

interface DetailShape {
  cos: number
  sin: number
}

// Terminals and corners follow the strokes they end, scaled as a whole.
const shapeDetails = (
  segments: Segment[],
  base: Point[],
  factor: number
): DetailShape[] => {
  const byPath = new Map<number, Segment[]>()
  for (const segment of segments) {
    const list = byPath.get(segment.path)
    if (list) {
      list.push(segment)
    } else {
      byPath.set(segment.path, [segment])
    }
  }
  const nearestTurn = (list: Segment[], index: number, step: 1 | -1) => {
    for (let offset = 1; offset < list.length; offset += 1) {
      const at = (index + step * offset + list.length * offset) % list.length
      const { isDetail, controls } = list[at]!
      if (!isDetail) {
        return step > 0
          ? turnBetween(controls[0]!, controls[1]!, base)
          : turnBetween(controls.at(-2)!, controls.at(-1)!, base)
      }
    }
    return 0
  }
  return [...byPath.values()].flatMap((list) =>
    list.map((segment, index) => {
      const turn = segment.isDetail
        ? (nearestTurn(list, index, -1) + nearestTurn(list, index, 1)) / 2
        : 0
      return { cos: Math.cos(turn) * factor, sin: Math.sin(turn) * factor }
    })
  )
}

const shapeDelta = (from: Point, to: Point, { cos, sin }: DetailShape) => {
  const x = to.x - from.x
  const y = to.y - from.y
  return { x: x * cos - y * sin, y: x * sin + y * cos }
}

type Side = keyof Rect

const SIDES: Side[] = ['xMin', 'xMax', 'yMin', 'yMax']
const axisOf = (side: Side) => (side.startsWith('x') ? 'x' : 'y')

// How far a point lies past a side, negative inside the box.
const excessOf = (point: Point, side: Side, box: Rect) =>
  (point[axisOf(side)] - box[side]) * (side.endsWith('Max') ? 1 : -1)

interface BoxPin {
  anchor: Anchor
  side: Side
}

const findPins = (
  edges: Edge[],
  toPoint: (anchor: Anchor) => Point,
  box: Rect,
  minExcess: number
): BoxPin[] =>
  edges.flatMap(({ to }) =>
    SIDES.filter((side) => excessOf(toPoint(to), side, box) > minExcess).map(
      (side) => ({ anchor: to, side })
    )
  )

// Moves nodes off the warped positions so that slanted and curved strokes,
// terminals and corners keep their size too.
const solvePositions = (
  outline: Outline,
  stemSpans: Span[],
  gapSpans: Span[],
  base: Point[],
  targetBox: Rect,
  stemSize: number,
  stemFactor: Point,
  detailShapes: DetailShape[],
  anchorWeight: number,
  pins: BoxPin[]
): Point[] => {
  const { nodeCount, segments } = outline
  const system = new LeastSquares(nodeCount * 2)

  const addDifference = (
    from: Anchor,
    to: Anchor,
    along: Point,
    target: number,
    weight: number
  ) => {
    const columns: number[] = []
    const factors: number[] = []
    let offset = 0
    const push = (anchor: Anchor, sign: number) =>
      anchor.nodes.forEach((node, index) => {
        const share = anchor.weights[index]! * sign
        offset += share * (base[node]!.x * along.x + base[node]!.y * along.y)
        if (along.x !== 0) {
          columns.push(node)
          factors.push(share * along.x)
        }
        if (along.y !== 0) {
          columns.push(nodeCount + node)
          factors.push(share * along.y)
        }
      })
    push(to, 1)
    push(from, -1)
    system.add(columns, factors, target - offset, weight)
  }

  for (let index = 0; index < nodeCount * 2; index += 1) {
    system.add([index], [1], 0, anchorWeight)
  }

  for (const { edge, start, end, size } of stemSpans) {
    const along = faceNormal(edge, base)
    addDifference(
      start,
      end,
      along,
      -size * blendByDirection(along, stemFactor.x, stemFactor.y),
      (WEIGHTS.stem * edge.length) / stemSize
    )
  }

  for (const { edge, start, end, size } of gapSpans) {
    const along = faceNormal(edge, base)
    const from = placeAnchor(start, base)
    const to = placeAnchor(end, base)
    addDifference(
      start,
      end,
      along,
      (to.x - from.x) * along.x + (to.y - from.y) * along.y,
      (WEIGHTS.gap * edge.length) / Math.max(size, stemSize / 4)
    )
  }

  const keepDirection = (from: Anchor, to: Anchor, direction: Point) =>
    addDifference(
      from,
      to,
      { x: direction.y, y: -direction.x },
      0,
      WEIGHTS.direction *
        Math.min(1, stemSize / Math.max(EPSILON, distance(from, to)))
    )

  let pathStart = 0
  segments.forEach((segment, index) => {
    if (segments[pathStart]!.path !== segment.path) {
      pathStart = index
    }
    const { controls, length, isDetail } = segment
    const isLast = segments[index + 1]?.path !== segment.path
    const next = segments[isLast ? pathStart : index + 1]!.controls
    const placed = controls.map((control) => placeAnchor(control, base))
    for (let at = 1; at < controls.length; at += 1) {
      const from = controls[at - 1]!
      const to = controls[at]!
      const weight = isDetail
        ? WEIGHTS.detail
        : (WEIGHTS.shape * stemSize) / Math.max(length, stemSize / 4)
      const wanted = isDetail
        ? shapeDelta(from, to, detailShapes[index]!)
        : {
            x: placed[at]!.x - placed[at - 1]!.x,
            y: placed[at]!.y - placed[at - 1]!.y,
          }
      addDifference(from, to, { x: 1, y: 0 }, wanted.x, weight)
      addDifference(from, to, { x: 0, y: 1 }, wanted.y, weight)
      const direction = directionOf(placed[at - 1]!, placed[at]!)
      if (!isDetail && direction) {
        keepDirection(from, to, direction)
      }
    }
    // Curves that join smoothly must still do so.
    const before = controls.at(-2)!
    const joint = controls.at(-1)!
    const after = next[1]!
    const turnIn = directionOf(before, joint)
    const turnOut = directionOf(joint, after)
    if (
      turnIn &&
      turnOut &&
      turnIn.x * turnOut.x + turnIn.y * turnOut.y > 0 &&
      Math.abs(turnIn.x * turnOut.y - turnIn.y * turnOut.x) < SMOOTH_TURN
    ) {
      const joined = directionOf(
        placeAnchor(before, base),
        placeAnchor(after, base)
      )
      if (joined) {
        keepDirection(before, joint, joined)
        keepDirection(joint, after, joined)
      }
    }
  })

  for (const { anchor, side } of pins) {
    const axis = axisOf(side)
    const column = axis === 'x' ? 0 : nodeCount
    system.add(
      anchor.nodes.map((node) => node + column),
      anchor.weights,
      targetBox[side] - placeAnchor(anchor, base)[axis],
      WEIGHTS.box
    )
  }

  const moves = system.solve()
  return base.map((point, index) => ({
    x: point.x + moves[index]!,
    y: point.y + moves[nodeCount + index]!,
  }))
}

const turnOf = (a: Point, b: Point, c: Point) =>
  (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)

interface PlacedEdge {
  path: number
  segment: number
  from: Point
  to: Point
}

// Separate strokes may overlap by design, so those are told apart by contour.
const crossingKeyOf = (a: PlacedEdge, b: PlacedEdge) => {
  const [first, second] =
    a.path === b.path
      ? [`s${Math.min(a.segment, b.segment)}`, Math.max(a.segment, b.segment)]
      : [`p${Math.min(a.path, b.path)}`, Math.max(a.path, b.path)]
  return `${first}:${second}`
}

const findCrossings = (edges: PlacedEdge[]) => {
  const keys = new Set<string>()
  const boxes = edges.map((edge) => ({
    ...edge,
    xMin: Math.min(edge.from.x, edge.to.x),
    xMax: Math.max(edge.from.x, edge.to.x),
    yMin: Math.min(edge.from.y, edge.to.y),
    yMax: Math.max(edge.from.y, edge.to.y),
  }))
  boxes.sort((left, right) => left.xMin - right.xMin)
  for (let first = 0; first < boxes.length; first += 1) {
    const a = boxes[first]!
    for (let second = first + 1; second < boxes.length; second += 1) {
      const b = boxes[second]!
      if (b.xMin > a.xMax) {
        break
      }
      if (
        a.yMin <= b.yMax &&
        b.yMin <= a.yMax &&
        turnOf(a.from, a.to, b.from) * turnOf(a.from, a.to, b.to) < -EPSILON &&
        turnOf(b.from, b.to, a.from) * turnOf(b.from, b.to, a.to) < -EPSILON
      ) {
        keys.add(crossingKeyOf(a, b))
      }
    }
  }
  return keys
}

const MAX_UNEVEN_SHARE = 0.15
const STEM_TOLERANCE = 1 / 6
const MIN_COUNTER = 0.35
const DETAIL_TOLERANCE = 0.5
const MAX_DISTORTED_SHARE = 0.2
const MIN_STEM_SHARE = 0.85
const MAX_PIN_ROUNDS = 5
const ANCHOR_WEIGHTS = [0.05, 2, 20]
const RATIO_RANGE = { min: 0.5, max: 2 }

const areasOf = (edges: PlacedEdge[]) => {
  const areas = new Map<number, number>()
  for (const { from, to, path } of edges) {
    areas.set(path, (areas.get(path) ?? 0) + from.x * to.y - to.x * from.y)
  }
  return areas
}

const isValidBox = (box: Rect) =>
  Object.values(box).every(Number.isFinite) &&
  box.xMax > box.xMin &&
  box.yMax > box.yMin

const measureSpans = (
  stemSpans: Span[],
  gapSpans: Span[],
  base: Point[],
  positions: Point[],
  stemFactor: Point
) => {
  let stemLength = 0
  let unevenLength = 0
  for (const { edge, start, end, size } of stemSpans) {
    const along = faceNormal(edge, base)
    const from = placeAnchor(start, positions)
    const to = placeAnchor(end, positions)
    const wanted = size * blendByDirection(along, stemFactor.x, stemFactor.y)
    const got = (from.x - to.x) * along.x + (from.y - to.y) * along.y
    stemLength += edge.length
    // Rounding alone can move each face by half a unit.
    if (Math.abs(got - wanted) > Math.max(1.5, wanted * STEM_TOLERANCE)) {
      unevenLength += edge.length
    }
  }
  let narrowestCounter = 1
  for (const { edge, start, end } of gapSpans) {
    const along = faceNormal(edge, base)
    const reach = (points: Point[]) => {
      const from = placeAnchor(start, points)
      const to = placeAnchor(end, points)
      return (to.x - from.x) * along.x + (to.y - from.y) * along.y
    }
    const expected = reach(base)
    if (expected > EPSILON) {
      narrowestCounter = Math.min(narrowestCounter, reach(positions) / expected)
    }
  }
  return {
    unevenShare: stemLength > 0 ? unevenLength / stemLength : 0,
    narrowestCounter,
  }
}

const placedBounds = (edges: Edge[], positions: Point[]): Rect => {
  const points = edges.map(({ to }) => placeAnchor(to, positions))
  return {
    xMin: Math.min(...points.map(({ x }) => x)),
    xMax: Math.max(...points.map(({ x }) => x)),
    yMin: Math.min(...points.map(({ y }) => y)),
    yMax: Math.max(...points.map(({ y }) => y)),
  }
}

// Takes up the few units that pinning single points leaves over.
const snapToBox = (points: Point[], from: Rect, to: Rect): Point[] => {
  const scaleX = (to.xMax - to.xMin) / (from.xMax - from.xMin)
  const scaleY = (to.yMax - to.yMin) / (from.yMax - from.yMin)
  return points.map(({ x, y }) => ({
    x: to.xMin + (x - from.xMin) * scaleX,
    y: to.yMin + (y - from.yMin) * scaleY,
  }))
}

// Share of the terminals and corners that did not keep their shape.
const measureDetails = (
  segments: Segment[],
  positions: Point[],
  detailShapes: DetailShape[]
) => {
  let total = 0
  let distorted = 0
  segments.forEach(({ controls, isDetail }, index) => {
    if (!isDetail) {
      return
    }
    const [first, last] = [controls[0]!, controls.at(-1)!]
    const from = placeAnchor(first, positions)
    const to = placeAnchor(last, positions)
    const shape = shapeDelta(first, last, detailShapes[index]!)
    const wanted = Math.hypot(shape.x, shape.y)
    const error = Math.hypot(to.x - from.x - shape.x, to.y - from.y - shape.y)
    total += wanted
    if (error > Math.max(3, wanted * DETAIL_TOLERANCE)) {
      distorted += wanted
    }
  })
  return total > 0 ? distorted / total : 0
}

// The outline of `paths` fills `targetBox` afterwards. Look at `isTrusted`
// before using the result without showing it to anyone.
export const fitPart = (
  paths: PathData[],
  targetBox: Rect,
  options: PartScalingOptions = {}
): PartScalingResult => {
  const unchanged = (issue: PartScalingIssue): PartScalingResult => ({
    paths,
    isTrusted: false,
    issues: [issue],
    scale: { x: 1, y: 1 },
    sourceStems: null,
    unevenShare: 0,
    distortedShare: 0,
    narrowestCounter: 1,
  })
  if (!isValidBox(targetBox)) {
    return unchanged('invalidBox')
  }
  if (paths.some((path) => !path.closed)) {
    return unchanged('openPath')
  }
  const outline = readOutline(paths)
  const { edges, bounds } = outline
  if (edges.length === 0 || !isValidBox(bounds)) {
    return unchanged('empty')
  }

  const issues = new Set<PartScalingIssue>()
  const scale = {
    x: (targetBox.xMax - targetBox.xMin) / (bounds.xMax - bounds.xMin),
    y: (targetBox.yMax - targetBox.yMin) / (bounds.yMax - bounds.yMin),
  }
  const inkSpans = edges.flatMap((edge) => castRay(edges, edge, -1) ?? [])
  const gapSpans = edges.flatMap((edge) => castRay(edges, edge, 1) ?? [])
  const stems = stemWidthsOf(inkSpans)
  if (!stems) {
    issues.add('noStems')
  }
  const usedStems = stems ?? { x: 1, y: 1 }
  const stemSpans = stems ? inkSpans.filter((span) => isStem(span, stems)) : []
  const stemSize = Math.max(usedStems.x, usedStems.y)
  const stemFactor = {
    x: (options.targetStems?.x ?? usedStems.x) / usedStems.x,
    y: (options.targetStems?.y ?? usedStems.y) / usedStems.y,
  }
  if (
    targetBox.xMax - targetBox.xMin < usedStems.x * stemFactor.x ||
    targetBox.yMax - targetBox.yMin < usedStems.y * stemFactor.y
  ) {
    issues.add('tooSmall')
  }
  if (
    [scale.x, scale.y].some(
      (ratio) => ratio < RATIO_RANGE.min || ratio > RATIO_RANGE.max
    )
  ) {
    issues.add('extremeRatio')
  }
  markDetails(outline, stemSpans, stemSize)

  const warps = {
    x: buildAxisWarp(
      'x',
      stemSpans,
      { min: bounds.xMin, max: bounds.xMax },
      { min: targetBox.xMin, max: targetBox.xMax },
      stemFactor.x,
      stemSize
    ),
    y: buildAxisWarp(
      'y',
      stemSpans,
      { min: bounds.yMin, max: bounds.yMax },
      { min: targetBox.yMin, max: targetBox.yMax },
      stemFactor.y,
      stemSize
    ),
  }
  const base = outline.points.map(({ x, y }) => ({
    x: warps.x.at(x),
    y: warps.y.at(y),
  }))
  const reachedFactor = {
    x: stemFactor.x * warps.x.stemShare,
    y: stemFactor.y * warps.y.stemShare,
  }
  const detailFactor =
    Math.min(1, Math.sqrt(Math.min(scale.x, scale.y))) *
    Math.sqrt(reachedFactor.x * reachedFactor.y)
  // Adding zero turns -0 into 0.
  const settle = (value: number) =>
    options.round === false ? value : Math.round(value) + 0
  const detailShapes = shapeDetails(outline.segments, base, detailFactor)
  const wasCrossing = findCrossings(edges)
  const areasBefore = areasOf(edges)
  const inspect = (points: Point[]) => {
    const positions = points.map(({ x, y }) => ({ x: settle(x), y: settle(y) }))
    const placed = edges.map((edge) => ({
      path: edge.path,
      segment: edge.segment,
      from: placeAnchor(edge.from, positions),
      to: placeAnchor(edge.to, positions),
    }))
    return {
      positions,
      placed,
      isCrossing: [...findCrossings(placed)].some(
        (key) => !wasCrossing.has(key)
      ),
      isFlipped: [...areasOf(placed)].some(
        ([path, area]) => area * areasBefore.get(path)! <= 0
      ),
      ...measureSpans(stemSpans, gapSpans, base, positions, reachedFactor),
    }
  }
  const isSound = ({ isCrossing, isFlipped, narrowestCounter }: Attempt) =>
    !isCrossing && !isFlipped && narrowestCounter >= MIN_COUNTER
  type Attempt = ReturnType<typeof inspect>
  let attempt = inspect(snapToBox(base, placedBounds(edges, base), targetBox))
  // The warp alone never crosses but thins slanted strokes, so it is last.
  const extremes = findPins(edges, (anchor) => anchor, bounds, -0.5)
  for (const anchorWeight of ANCHOR_WEIGHTS) {
    let pins = extremes
    let solved = base
    for (let round = 0; round < MAX_PIN_ROUNDS; round += 1) {
      solved = solvePositions(
        outline,
        stemSpans,
        gapSpans,
        base,
        targetBox,
        stemSize,
        reachedFactor,
        detailShapes,
        anchorWeight,
        pins
      )
      const placeSolved = (anchor: Anchor) => placeAnchor(anchor, solved)
      const outside = findPins(edges, placeSolved, targetBox, 1)
      if (outside.length === 0) {
        break
      }
      // Pinning all of them would press a round terminal flat.
      pins = SIDES.flatMap((side) => {
        const beyond = outside.filter((pin) => pin.side === side)
        const excess = ({ anchor }: BoxPin) =>
          excessOf(placeSolved(anchor), side, targetBox)
        return beyond.length > 0
          ? [
              beyond.reduce((far, pin) =>
                excess(pin) > excess(far) ? pin : far
              ),
            ]
          : pins.filter((pin) => pin.side === side)
      })
    }
    const next = inspect(
      snapToBox(solved, placedBounds(edges, solved), targetBox)
    )
    if (isSound(next)) {
      attempt = next
      break
    }
  }
  const { positions, unevenShare, narrowestCounter } = attempt
  if (attempt.isCrossing) {
    issues.add('crossing')
  }
  if (attempt.isFlipped) {
    issues.add('flippedContour')
  }
  if (narrowestCounter < MIN_COUNTER) {
    issues.add('collapsedCounter')
  }
  if (unevenShare > MAX_UNEVEN_SHARE) {
    issues.add('unevenStems')
  }
  const distortedShare = measureDetails(
    outline.segments,
    positions,
    detailShapes
  )
  if (distortedShare > MAX_DISTORTED_SHARE) {
    issues.add('distortedDetails')
  }
  if (Math.min(warps.x.stemShare, warps.y.stemShare) < MIN_STEM_SHARE) {
    issues.add('thinnedStems')
  }

  let node = 0
  return {
    paths: paths.map((path) => ({
      ...path,
      nodes: path.nodes.map((old) => ({ ...old, ...positions[node++]! })),
    })),
    isTrusted: issues.size === 0,
    issues: [...issues],
    scale,
    sourceStems: stems,
    unevenShare,
    distortedShare,
    narrowestCounter,
  }
}
