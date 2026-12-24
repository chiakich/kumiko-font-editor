import type { PathData, PathNode } from '@/domain'
import { isOnCurveNode } from '@/domain/glyphGeometry'
import {
  cross,
  distance,
  dot,
  mix,
  subtract,
  tracePoints,
  type Point,
} from '@/lib/curves/bezier'
import {
  listCurves,
  nextKnot,
  readContour,
  type Contour,
} from '@/lib/curves/contour'
import { getStroke } from '@/lib/strokes/stroke'

export type OutlineFaultKind =
  | 'open'
  | 'scrap'
  | 'doubledPoint'
  | 'spike'
  | 'nearLevel'
  | 'covered'
  | 'doubledContour'

export interface OutlineFault {
  id: string
  kind: OutlineFaultKind
  pathId: string
  // The point itself, or where the line begins.
  nodeId: string | null
  // The copy that stays, for a contour that is there twice.
  keptPathId: string | null
  // The same in every master, unlike the ids.
  spot: string
  place: Point
  // What is wrong, drawn once it is picked.
  trace: Point[]
  // What it looks like wherever it is, to know it again later.
  shape: string
  canFix: boolean
  isBlocking: boolean
  // Both ends of an open contour are in one place.
  isTouching: boolean
  // For a line that is not quite level or upright.
  isUpright: boolean
  offBy: number
  // The two copies run against each other, so neither is visible.
  isCancelled: boolean
}

// Thresholds are measured on fonts, see docs/quality-check-architecture.md.
const SAME_PLACE = 0.01
const SCRAP_SIZE = 4
const COPY_SLACK = 1
const SPIKE_WIDTH = 1
const SPIKE_TURN = Math.cos((6 * Math.PI) / 180)
const LEVEL_LENGTH = 200
const LEVEL_REACH = 150
const LEVEL_OVERLAP = 0.8
const LEAST_OFF = 0.5
const CLOSABLE_GAP = 50
const CURVE_STEPS = 8
const COVER_STRIDE = 10

interface Box {
  xMin: number
  xMax: number
  yMin: number
  yMax: number
}

interface Shape {
  path: PathData
  pathIndex: number
  contour: Contour
  // Made from a centre line, so its points are not drawn by hand.
  isStroke: boolean
  polygon: Point[]
  box: Box
  area: number
}

interface Line {
  start: PathNode
  end: PathNode
  isUpright: boolean
  level: number
  from: number
  to: number
}

const isSamePlace = (one: Point, other: Point) =>
  distance(one, other) <= SAME_PLACE

const getBox = (points: Point[]): Box => {
  const box = {
    xMin: Infinity,
    xMax: -Infinity,
    yMin: Infinity,
    yMax: -Infinity,
  }
  for (const { x, y } of points) {
    box.xMin = Math.min(box.xMin, x)
    box.xMax = Math.max(box.xMax, x)
    box.yMin = Math.min(box.yMin, y)
    box.yMax = Math.max(box.yMax, y)
  }
  return box
}

const holdsBox = (outer: Box, inner: Box) =>
  outer.xMin <= inner.xMin &&
  outer.xMax >= inner.xMax &&
  outer.yMin <= inner.yMin &&
  outer.yMax >= inner.yMax

const getPolygonArea = (points: Point[]) =>
  points.reduce(
    (sum, point, index) =>
      sum + cross(point, points[(index + 1) % points.length]!),
    0
  ) / 2

const windingAt = (point: Point, { polygon, box }: Shape) => {
  if (
    point.x < box.xMin ||
    point.x > box.xMax ||
    point.y < box.yMin ||
    point.y > box.yMax
  ) {
    return 0
  }
  let winding = 0
  polygon.forEach((from, index) => {
    const to = polygon[(index + 1) % polygon.length]!
    if (from.y <= point.y === to.y <= point.y) return
    const side = cross(subtract(to, from), subtract(point, from))
    if (to.y > from.y && side > 0) winding += 1
    if (to.y < from.y && side < 0) winding -= 1
  })
  return winding
}

// Files from OpenType fonts say the first point again where a contour ends.
export const withoutRepeatedStart = (path: PathData): PathData => {
  const { nodes, closed } = path
  const [first] = nodes
  const last = nodes.at(-1)
  if (
    !closed ||
    nodes.length < 3 ||
    !isOnCurveNode(first) ||
    !isOnCurveNode(last) ||
    !isSamePlace(first, last)
  ) {
    return path
  }
  const start: PathNode = { ...first, segmentType: last.segmentType }
  return { ...path, nodes: [start, ...nodes.slice(1, -1)] }
}

const readShape = (path: PathData, pathIndex: number): Shape | null => {
  const contour = path.closed ? readContour(withoutRepeatedStart(path)) : null
  if (!contour) return null
  const polygon = contour.segments.flatMap((_, index) =>
    listCurves(contour, index).flatMap((curve) =>
      tracePoints(curve, CURVE_STEPS).slice(0, -1)
    )
  )
  return {
    path,
    pathIndex,
    contour,
    isStroke: getStroke(path) !== null,
    polygon,
    box: getBox(polygon),
    area: getPolygonArea(polygon),
  }
}

const describe = (...points: Point[]) =>
  points.map(({ x, y }) => `${Math.round(x)},${Math.round(y)}`).join(' ')

const describeSize = ({ box, path }: Pick<Shape, 'box' | 'path'>) =>
  `${describe({ x: box.xMax - box.xMin, y: box.yMax - box.yMin })} ${path.nodes.length}`

type FaultDetails = Partial<OutlineFault> &
  Pick<OutlineFault, 'kind' | 'place' | 'shape'>

const makeFault = (
  path: PathData,
  pathIndex: number,
  node: PathNode | null,
  details: FaultDetails
): OutlineFault => ({
  id: [details.kind, path.id, node?.id ?? ''].join('/'),
  pathId: path.id,
  nodeId: node?.id ?? null,
  keptPathId: null,
  spot: [details.kind, pathIndex, node ? path.nodes.indexOf(node) : ''].join(
    '/'
  ),
  trace: [],
  canFix: true,
  isBlocking: false,
  isTouching: false,
  isUpright: false,
  offBy: 0,
  isCancelled: false,
  ...details,
})

const findUnfinished = (
  path: PathData,
  pathIndex: number,
  paths: PathData[],
  unit: number
): OutlineFault | null => {
  const { nodes, closed } = path
  const [first] = nodes
  const last = nodes.at(-1)
  if (!first || !last) return null
  const box = getBox(nodes)
  const isTiny =
    box.xMax - box.xMin <= SCRAP_SIZE && box.yMax - box.yMin <= SCRAP_SIZE
  if (isTiny || (closed && nodes.length < 3)) {
    return makeFault(path, pathIndex, null, {
      kind: 'scrap',
      place: first,
      trace: nodes.length > 1 ? nodes : [],
      shape: describeSize({ box, path }),
      // A point alone with a name is how old files write an anchor.
      canFix: nodes.length > 1 || !first.name,
      isBlocking: !closed || nodes.length < 3,
    })
  }
  if (closed) return null
  const gap = distance(first, last)
  const isNearOther = paths.some(
    (other) =>
      other !== path &&
      !other.closed &&
      [other.nodes[0], other.nodes.at(-1)].some(
        (end) =>
          end && Math.min(distance(end, first), distance(end, last)) <= gap
      )
  )
  return makeFault(path, pathIndex, null, {
    kind: 'open',
    place:
      gap <= CLOSABLE_GAP * unit
        ? { x: (first.x + last.x) / 2, y: (first.y + last.y) / 2 }
        : last,
    trace: [first, last],
    shape: describe(subtract(last, first)),
    canFix:
      gap <= CLOSABLE_GAP * unit &&
      nodes.length > 2 &&
      !isNearOther &&
      isOnCurveNode(first) &&
      isOnCurveNode(last),
    isBlocking: true,
    isTouching: gap <= SAME_PLACE,
  })
}

// The knots that the path has, as the contour may be read from a copy of it.
const nodeOf = ({ path }: Shape, { id }: PathNode) =>
  path.nodes.find((node) => node.id === id) ?? null

const findDoubledPoints = (shape: Shape) => {
  const { contour, path, pathIndex } = shape
  const { knots, segments } = contour
  if (segments.length < 3) return []
  return segments.flatMap(({ handles }, index) => {
    const knot = knots[index]!
    const next = nextKnot(contour, index)
    if (![...handles, next].every((point) => isSamePlace(knot, point))) {
      return []
    }
    const before = knots.at(index - 1)!
    const after = nextKnot(contour, (index + 1) % knots.length)
    return makeFault(path, pathIndex, nodeOf(shape, knot), {
      kind: 'doubledPoint',
      place: knot,
      shape: describe(subtract(knot, before), subtract(after, knot)),
    })
  })
}

const findSpikes = (shape: Shape, unit: number) => {
  const { contour, path, pathIndex } = shape
  const { knots, segments } = contour
  return knots.flatMap((tip, index) => {
    if (segments.at(index - 1)!.kind !== 'line') return []
    if (segments[index]!.kind !== 'line') return []
    const before = knots.at(index - 1)!
    const after = nextKnot(contour, index)
    const out = subtract(tip, before)
    const back = subtract(tip, after)
    const [shorter, longer] = [out, back]
      .map((side) => Math.hypot(side.x, side.y))
      .sort((one, other) => one - other) as [number, number]
    if (
      shorter < unit ||
      dot(out, back) < SPIKE_TURN * shorter * longer ||
      Math.abs(cross(out, back)) / longer > SPIKE_WIDTH * unit
    ) {
      return []
    }
    return makeFault(path, pathIndex, nodeOf(shape, tip), {
      kind: 'spike',
      place: tip,
      trace: [before, tip, after],
      shape: describe(out, back),
      canFix: knots.length > 3,
    })
  })
}

const readLine = (start: PathNode, end: PathNode): Line => {
  const isUpright = Math.abs(end.y - start.y) > Math.abs(end.x - start.x)
  const [along, across] = isUpright
    ? (['y', 'x'] as const)
    : (['x', 'y'] as const)
  return {
    start,
    end,
    isUpright,
    level: start[across],
    from: Math.min(start[along], end[along]),
    to: Math.max(start[along], end[along]),
  }
}

const offLevel = ({ start, end, isUpright }: Line) =>
  isUpright ? Math.abs(end.x - start.x) : Math.abs(end.y - start.y)

// Only the edge of a stroke with square ends, whose other edge is exact: slanted
// strokes and those of a brush are meant to be as they are.
const findNearlyLevel = (shapes: Shape[], unit: number) => {
  const exact: Line[] = []
  const nearly: Array<{ shape: Shape; line: Line }> = []
  for (const shape of shapes) {
    const { contour, isStroke } = shape
    const { knots, segments } = contour
    segments.forEach(({ kind }, index) => {
      if (kind !== 'line') return
      const line = readLine(knots[index]!, nextKnot(contour, index))
      if (line.to - line.from < LEVEL_LENGTH * LEVEL_OVERLAP * unit) return
      const offBy = offLevel(line)
      if (offBy <= SAME_PLACE) {
        exact.push(line)
        return
      }
      const isEnd = (side: number) => {
        const at = (index + side + segments.length) % segments.length
        const end = readLine(knots[at]!, nextKnot(contour, at))
        return (
          segments[at]!.kind === 'line' &&
          end.isUpright !== line.isUpright &&
          offLevel(end) <= SAME_PLACE
        )
      }
      if (
        !isStroke &&
        segments.length > 3 &&
        line.to - line.from >= LEVEL_LENGTH * unit &&
        offBy >= LEAST_OFF &&
        offBy <= Math.max(1, unit) &&
        isEnd(-1) &&
        isEnd(1)
      ) {
        nearly.push({ shape, line })
      }
    })
  }
  return nearly.flatMap(({ shape, line }) => {
    const { start, end, isUpright, level, from, to } = line
    const hasExactSide = exact.some(
      (other) =>
        other.isUpright === isUpright &&
        Math.abs(other.level - level) <= LEVEL_REACH * unit &&
        Math.min(other.to, to) - Math.max(other.from, from) >=
          (to - from) * LEVEL_OVERLAP
    )
    return hasExactSide
      ? makeFault(shape.path, shape.pathIndex, nodeOf(shape, start), {
          kind: 'nearLevel',
          place: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
          trace: [start, end],
          shape: describe(subtract(end, start)),
          isUpright,
          offBy: Math.round(offLevel(line) * 10) / 10,
        })
      : []
  })
}

const isCopy = (one: Shape, other: Shape) => {
  const [own, theirs] = [one, other].map(({ contour }) => contour.path.nodes)
  const isNear = (point: Point, copy: Point) =>
    Math.abs(point.x - copy.x) <= COPY_SLACK &&
    Math.abs(point.y - copy.y) <= COPY_SLACK
  if (
    own!.length !== theirs!.length ||
    !isNear(
      { x: one.box.xMin, y: one.box.yMin },
      { x: other.box.xMin, y: other.box.yMin }
    ) ||
    !isNear(
      { x: one.box.xMax, y: one.box.yMax },
      { x: other.box.xMax, y: other.box.yMax }
    )
  ) {
    return false
  }
  const count = own!.length
  const step = Math.sign(one.area) === Math.sign(other.area) ? 1 : -1
  return theirs!.some((_, start) =>
    own!.every((node, index) => {
      const copy = theirs![(start + index * step + count * 2) % count]!
      return node.kind === copy.kind && isNear(node, copy)
    })
  )
}

const pickPlace = (points: Point[]) =>
  points.reduce((best, point) =>
    point.x + point.y > best.x + best.y ? point : best
  )

const traceShape = ({ polygon }: Shape) => [...polygon, polygon[0]!]

const listCopies = (shapes: Shape[]) =>
  shapes.flatMap((copy, index) => {
    const twin = shapes.slice(0, index).find((shape) => isCopy(shape, copy))
    return twin ? [{ twin, copy }] : []
  })

const makeCopyFault = (
  { twin, copy }: { twin: Shape; copy: Shape },
  shapes: Shape[]
) => {
  const isCancelled = Math.sign(twin.area) !== Math.sign(copy.area)
  let [gone, kept] =
    twin.isStroke || !copy.isStroke ? [copy, twin] : [twin, copy]
  if (isCancelled) {
    const others = shapes.filter((shape) => shape !== twin && shape !== copy)
    const around = others.reduce(
      (sum, shape) => sum + windingAt(copy.polygon[0]!, shape),
      0
    )
    const largest = others.reduce<Shape | null>(
      (best, shape) =>
        Math.abs(shape.area) > Math.abs(best?.area ?? 0) ? shape : best,
      null
    )
    // Inside of ink it was a hole, elsewhere it runs like the rest and against
    // the holes in it.
    const rest =
      largest &&
      (holdsBox(copy.box, largest.box) ? -largest.area : largest.area)
    const wanted = -around || rest || twin.area
    if (Math.sign(gone.area) === Math.sign(wanted)) {
      ;[gone, kept] = [kept, gone]
    }
  }
  return makeFault(gone.path, gone.pathIndex, null, {
    kind: 'doubledContour',
    keptPathId: kept.path.id,
    place: pickPlace(copy.contour.knots),
    trace: traceShape(copy),
    shape: describeSize(copy),
    isCancelled,
  })
}

const walkAlong = ({ polygon }: Shape, stride: number) =>
  polygon.flatMap((from, index) => {
    const to = polygon[(index + 1) % polygon.length]!
    const steps = Math.max(1, Math.ceil(distance(from, to) / stride))
    return Array.from({ length: steps }, (_, step) =>
      mix(from, to, step / steps)
    )
  })

// Ink inside of ink that runs the same way: a hole that is not cut out.
const isCovered = (inner: Shape, shapes: Shape[], unit: number) => {
  const direction = Math.sign(inner.area)
  const others = shapes.filter((shape) => shape !== inner)
  return (
    others.some(
      (outer) =>
        Math.sign(outer.area) === direction &&
        Math.abs(outer.area) > Math.abs(inner.area) &&
        holdsBox(outer.box, inner.box)
    ) &&
    walkAlong(inner, COVER_STRIDE * unit).every(
      (point) =>
        others.reduce((sum, shape) => sum + windingAt(point, shape), 0) *
          direction >
        0
    ) &&
    // It could fill a part of what another contour leaves open.
    !others.some(({ polygon }) =>
      polygon.some((point) => windingAt(point, inner) !== 0)
    )
  )
}

const findInPaths = (paths: PathData[], unitsPerEm: number): OutlineFault[] => {
  const unit = unitsPerEm / 1000
  const isUsable = ({ nodes }: PathData) =>
    nodes.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))
  const unfinished = paths.map((path, index) =>
    isUsable(path) ? findUnfinished(path, index, paths, unit) : null
  )
  const shapes = paths.flatMap((path, index) =>
    unfinished[index] || !isUsable(path) ? [] : (readShape(path, index) ?? [])
  )
  const copies = listCopies(shapes)
  const copied = new Set(copies.flatMap(({ twin, copy }) => [twin, copy]))
  const drawn = shapes.filter(({ isStroke }) => !isStroke)
  return [
    ...unfinished.flatMap((fault) => fault ?? []),
    ...copies.map((pair) => makeCopyFault(pair, shapes)),
    ...drawn
      .filter((shape) => !copied.has(shape) && isCovered(shape, shapes, unit))
      .map((shape) =>
        makeFault(shape.path, shape.pathIndex, null, {
          kind: 'covered',
          place: pickPlace(shape.contour.knots),
          trace: traceShape(shape),
          shape: describeSize(shape),
        })
      ),
    ...drawn.flatMap(findDoubledPoints),
    ...drawn.flatMap((shape) => findSpikes(shape, unit)),
    ...findNearlyLevel(shapes, unit),
  ]
}

const known = new WeakMap<
  PathData[],
  { unitsPerEm: number; faults: OutlineFault[] }
>()

const findOnce = (paths: PathData[], unitsPerEm: number) => {
  const before = known.get(paths)
  if (before?.unitsPerEm === unitsPerEm) return before.faults
  const faults = findInPaths(paths, unitsPerEm)
  known.set(paths, { unitsPerEm, faults })
  return faults
}

// For paths out of the store, which never change. The other masters must have
// the same points: what only one of them has can be meant to vanish there.
export const listOutlineFaults = (
  paths: PathData[],
  otherMasters: PathData[][],
  unitsPerEm: number
): OutlineFault[] => {
  const faults = findOnce(paths, unitsPerEm)
  if (faults.length === 0 || otherMasters.length === 0) return faults
  const others = otherMasters.map(
    (other) =>
      new Map(findOnce(other, unitsPerEm).map((fault) => [fault.spot, fault]))
  )
  return faults.flatMap((fault) => {
    if (fault.kind === 'nearLevel') return fault
    const twins = others.map((other) => other.get(fault.spot))
    if (fault.kind !== 'open') return twins.every(Boolean) ? fault : []
    return {
      ...fault,
      isTouching:
        fault.isTouching && twins.every((twin) => twin?.isTouching ?? false),
    }
  })
}
