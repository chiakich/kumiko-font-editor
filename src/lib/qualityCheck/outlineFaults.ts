import type { PathData, PathNode } from '@/domain'
import { isOnCurveNode } from '@/domain/glyphGeometry'
import { cross, distance, dot, subtract, type Point } from '@/lib/curves/bezier'
import { nextKnot } from '@/lib/curves/contour'
import {
  SAME_PLACE,
  getBox,
  holdsBox,
  isWithoutLength,
  readShape,
  walkAlong,
  windingAt,
  type Shape,
} from '@/lib/qualityCheck/outlineShapes'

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
  // The point before it in the same place, with which it is one problem.
  followsSpot: string | null
  place: Point
  // What is wrong, drawn once it is picked.
  trace: Point[]
  // What it looks like and where in the glyph, to know it again later.
  shape: string
  canFix: boolean
  isBlocking: boolean
  // Both ends of an open contour are in one place.
  isTouching: boolean
  // For a line that is not quite level or upright.
  isUpright: boolean
  offBy: number
  // The two copies together show something else than one of them would.
  isCancelled: boolean
  // Only another master has it, where the fault has this id.
  elsewhere: { masterId: string; masterName: string; faultId: string } | null
}

// Thresholds are measured on fonts, see docs/quality-check-architecture.md.
const SCRAP_SIZE = 4
const COPY_SLACK = 1
const SPIKE_WIDTH = 1
const SPIKE_TURN = Math.cos((6 * Math.PI) / 180)
const LEVEL_LENGTH = 200
const LEVEL_REACH = 150
const LEVEL_OVERLAP = 0.8
const LEAST_OFF = 0.5
const CLOSABLE_GAP = 50
export const COVER_STRIDE = 10
// Points across a contour that tell what is filled in it.
const INK_STEPS = 16

interface Line {
  start: PathNode
  end: PathNode
  isUpright: boolean
  level: number
  from: number
  to: number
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
  followsSpot: null,
  trace: [],
  canFix: true,
  isBlocking: false,
  isTouching: false,
  isUpright: false,
  offBy: 0,
  isCancelled: false,
  elsewhere: null,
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
    box.xMax - box.xMin <= SCRAP_SIZE * unit &&
    box.yMax - box.yMin <= SCRAP_SIZE * unit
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
  const faults: OutlineFault[] = segments.flatMap((_, index) => {
    const knot = knots[index]!
    if (!isWithoutLength(contour, index)) return []
    const before = knots.at(index - 1)!
    const after = nextKnot(contour, (index + 1) % knots.length)
    return makeFault(path, pathIndex, nodeOf(shape, knot), {
      kind: 'doubledPoint',
      place: knot,
      shape: describe(subtract(knot, before), subtract(after, knot)),
    })
  })
  const spotOf = new Map(faults.map(({ nodeId, spot }) => [nodeId, spot]))
  return faults.map((fault) => {
    const index = knots.findIndex(({ id }) => id === fault.nodeId)
    return {
      ...fault,
      followsSpot: spotOf.get(knots.at(index - 1)!.id) ?? null,
    }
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

const listPointsWithin = (shape: Shape) => {
  const { xMin, xMax, yMin, yMax } = shape.box
  const steps = Array.from(
    { length: INK_STEPS },
    (_, step) => (step + 0.5) / INK_STEPS
  )
  return steps
    .flatMap((x) =>
      steps.map((y) => ({
        x: xMin + (xMax - xMin) * x,
        y: yMin + (yMax - yMin) * y,
      }))
    )
    .filter((point) => windingAt(point, shape) !== 0)
}

const sumWindings = (point: Point, shapes: Shape[]) =>
  shapes.reduce((sum, shape) => sum + windingAt(point, shape), 0)

const makeCopyFault = (
  { twin, copy }: { twin: Shape; copy: Shape },
  shapes: Shape[]
) => {
  const isAgainst = Math.sign(twin.area) !== Math.sign(copy.area)
  const others = shapes.filter((shape) => shape !== twin && shape !== copy)
  let [gone, kept] =
    twin.isStroke || !copy.isStroke ? [copy, twin] : [twin, copy]
  if (isAgainst) {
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
    const wanted = -sumWindings(copy.polygon[0]!, others) || rest || twin.area
    if (Math.sign(gone.area) === Math.sign(wanted)) {
      ;[gone, kept] = [kept, gone]
    }
  }
  const isCancelled =
    isAgainst ||
    // Two holes in one place are filled again.
    listPointsWithin(copy).some((point) => {
      const withOne = sumWindings(point, others) + windingAt(point, copy)
      return (withOne === 0) !== (withOne + windingAt(point, twin) === 0)
    })
  return makeFault(gone.path, gone.pathIndex, null, {
    kind: 'doubledContour',
    keptPathId: kept.path.id,
    // Which of the two has to go can differ between masters.
    spot: ['doubledContour', twin.pathIndex, copy.pathIndex].join('/'),
    place: pickPlace(copy.contour.knots),
    trace: traceShape(copy),
    shape: `${describeSize(copy)}${isCancelled ? ' cancelled' : ''}`,
    isCancelled,
  })
}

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
      (point) => sumWindings(point, others) * direction > 0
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
  const faults = [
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
  if (faults.length === 0) return faults
  const corner = getBox(paths.filter(isUsable).flatMap(({ nodes }) => nodes))
  return faults.map((fault) => ({
    ...fault,
    shape: `${fault.shape} @${describe(
      subtract(fault.place, { x: corner.xMin, y: corner.yMin })
    )}`,
  }))
}

// Whether a contour runs against the largest one, as a hole does.
const runsAgainst = (paths: PathData[], index: number) => {
  const areas = paths.map((path, at) => readShape(path, at)?.area ?? 0)
  const largest = areas.reduce(
    (best, area) => (Math.abs(area) > Math.abs(best) ? area : best),
    0
  )
  return areas[index]! * largest < 0
}

const getTurn = ({ nodes }: PathData) =>
  Math.sign(
    nodes.reduce(
      (sum, node, index) => sum + cross(nodes.at(index - 1)!, node),
      0
    )
  )

// Holes that another master fills, at the contour that this one has there.
export const findTurnedElsewhere = (
  ownPaths: PathData[],
  others: Array<{ id: string; name: string; paths: PathData[] }>,
  unitsPerEm: number
): OutlineFault[] => {
  if (ownPaths.length < 2) return []
  const turns = ownPaths.map(getTurn)
  const found = new Map<number, OutlineFault>()
  for (const other of others) {
    // Mostly all run alike, which is quick to see.
    const isTurned = other.paths.map(
      (path, index) => getTurn(path) !== turns[index]
    )
    if (isTurned.every((turned) => turned === isTurned[0])) continue
    const rest = others.filter((master) => master !== other)
    const faults = listOutlineFaults(
      other.paths,
      [ownPaths, ...rest.map(({ paths }) => paths)],
      unitsPerEm
    )
    for (const fault of faults) {
      if (fault.kind !== 'covered') continue
      const index = other.paths.findIndex(({ id }) => id === fault.pathId)
      const shape = readShape(ownPaths[index]!, index)
      if (!isTurned[index] || !shape || found.has(index)) continue
      found.set(index, {
        ...makeFault(shape.path, index, null, {
          kind: 'covered',
          place: pickPlace(shape.contour.knots),
          trace: traceShape(shape),
          shape: fault.shape,
          canFix: false,
        }),
        elsewhere: {
          masterId: other.id,
          masterName: other.name,
          faultId: fault.id,
        },
      })
    }
  }
  return [...found.values()]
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

const withoutFollowers = (faults: OutlineFault[]) => {
  const spots = new Set(faults.map(({ spot }) => spot))
  return faults.filter(
    ({ followsSpot }) => followsSpot === null || !spots.has(followsSpot)
  )
}

// What this master has at a place, whatever the others have there.
export const findFaultAt = (
  paths: PathData[],
  spot: string,
  unitsPerEm: number
) => findOnce(paths, unitsPerEm).find((fault) => fault.spot === spot) ?? null

// For paths out of the store, which never change. The other masters must have
// the same points: what only one of them has can be meant to vanish there.
export const listOutlineFaults = (
  paths: PathData[],
  otherMasters: PathData[][],
  unitsPerEm: number
): OutlineFault[] => {
  const faults = findOnce(paths, unitsPerEm)
  if (faults.length === 0) return faults
  if (otherMasters.length === 0) return withoutFollowers(faults)
  const others = otherMasters.map(
    (other) =>
      new Map(findOnce(other, unitsPerEm).map((fault) => [fault.spot, fault]))
  )
  const shared = faults.flatMap((fault) => {
    if (fault.kind === 'nearLevel') return fault
    const twins = others.map((other) => other.get(fault.spot))
    if (fault.kind === 'covered') {
      // One contour cannot be ink in one master and a hole in another.
      const index = paths.findIndex(({ id }) => id === fault.pathId)
      const isWrong = twins.every(
        (twin, at) => twin || runsAgainst(otherMasters[at]!, index)
      )
      return isWrong ? fault : []
    }
    if (fault.kind !== 'open') return twins.every(Boolean) ? fault : []
    return {
      ...fault,
      isTouching:
        fault.isTouching && twins.every((twin) => twin?.isTouching ?? false),
    }
  })
  return withoutFollowers(shared)
}
