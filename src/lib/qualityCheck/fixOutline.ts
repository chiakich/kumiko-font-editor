import type { GlyphLayerData, PathData, PathNode } from '@/domain'
import {
  getNodeSegmentType,
  isOnCurveNode,
  reverseNodes,
} from '@/domain/glyphGeometry'
import { areLayersAlike } from '@/font/alikeMasters'
import { haveCompatiblePaths } from '@/font/glyphCompatibility'
import { distance, type Curve } from '@/lib/curves/bezier'
import {
  listCurves,
  readContour,
  writeContour,
  type Contour,
} from '@/lib/curves/contour'
import { alignPathsTo } from '@/lib/masters/repairMasters'
import {
  COVER_STRIDE,
  findFaultAt,
  type OutlineFault,
} from '@/lib/qualityCheck/outlineFaults'
import {
  SAME_PLACE,
  isSamePlace,
  isWithoutLength,
  readShape,
  walkAlong,
  windingAt,
  withoutRepeatedStart,
} from '@/lib/qualityCheck/outlineShapes'
import { keepStroke } from '@/lib/strokes/reshapeStroke'

// The fault as it is in one master.
interface Case {
  layer: GlyphLayerData
  path: PathData
  // Null where the master has nothing to fix.
  fault: OutlineFault | null
}

// Undefined where there is no fix that is right in every master.
type Paths = Array<PathData | undefined>

const hasName = (node: PathNode | undefined) => Boolean(node?.name)

const closeContour = (path: PathData, isTouching: boolean) => {
  const [first, ...rest] = path.nodes
  const last = rest.at(-1)
  if (!isOnCurveNode(first) || !isOnCurveNode(last)) return
  if (isTouching && hasName(last)) return
  return {
    ...path,
    closed: true,
    nodes: isTouching
      ? [
          { ...first, segmentType: getNodeSegmentType(last) },
          ...rest.slice(0, -1),
        ]
      : [{ ...first, segmentType: 'line' as const }, ...rest],
  }
}

// Takes out a segment, and one of the points at its ends with it.
const dropSegment = (contour: Contour, index: number, keepsEnd = false) => {
  const { knots, segments } = contour
  const end = (index + 1) % knots.length
  const start = knots[index]!
  const kept = {
    ...(keepsEnd ? knots[end]! : start),
    segmentType: getNodeSegmentType(start),
  }
  return {
    ...contour,
    knots: knots.with(end, kept).toSpliced(index, 1),
    segments: segments.toSpliced(index, 1),
  }
}

const findKnots = (paths: PathData[], nodeIndex: number) => {
  const isFirst = paths[0]!.nodes.findIndex(isOnCurveNode) === nodeIndex
  // The first point that a file says again at the end is one with it.
  const isRepeated =
    isFirst && paths.every((path) => withoutRepeatedStart(path) !== path)
  return paths.map((path) => {
    const contour = readContour(isRepeated ? withoutRepeatedStart(path) : path)
    const index =
      contour?.knots.findIndex(({ id }) => id === path.nodes[nodeIndex]?.id) ??
      -1
    return contour && index >= 0 ? { contour, index } : null
  })
}

const mergeDoubledPoint = (paths: PathData[], nodeIndex: number): Paths => {
  let found = findKnots(paths, nodeIndex)
  let isMerged = false
  // Any number of points can be in the one place.
  while (
    found.every(
      (one) =>
        one &&
        one.contour.knots.length > 2 &&
        isWithoutLength(one.contour, one.index)
    )
  ) {
    const isNamed = (step: number) =>
      found.some(
        (one) =>
          one &&
          hasName(
            one.contour.knots[(one.index + step) % one.contour.knots.length]
          )
      )
    // A file may refer to a point by its name.
    const keepsNext = isNamed(1)
    if (keepsNext && isNamed(0)) break
    found = found.map((one) => {
      const contour = dropSegment(one!.contour, one!.index, keepsNext)
      return { contour, index: one!.index % contour.knots.length }
    })
    isMerged = true
  }
  return isMerged ? found.map((one) => writeContour(one!.contour)) : []
}

const cutSpike = (paths: PathData[], nodeIndex: number): Paths => {
  const cut = findKnots(paths, nodeIndex).map((one) => {
    if (!one || hasName(one.contour.knots[one.index])) return null
    const count = one.contour.knots.length
    return {
      contour: dropSegment(one.contour, (one.index - 1 + count) % count),
      index: Math.max(0, one.index - 1),
    }
  })
  // Only where the sides meet in all of them, or the masters would differ.
  const isClosed = cut.every((one) => {
    if (!one || one.contour.knots.length <= 3) return false
    const { knots } = one.contour
    const end = knots[(one.index + 1) % knots.length]!
    return isSamePlace(knots[one.index]!, end) && !hasName(end)
  })
  return cut.map((one) =>
    one
      ? writeContour(
          isClosed ? dropSegment(one.contour, one.index) : one.contour
        )
      : undefined
  )
}

const straighten = ({ layer, path, fault }: Case): PathData => {
  if (!fault) return path
  const { nodes } = path
  const axis = fault.isUpright ? 'x' : 'y'
  const [start, end] = fault.trace as [PathNode, PathNode]
  // The level that more points are on is the one that was meant.
  const count = (level: number) =>
    layer.paths.reduce(
      (sum, one) =>
        sum + one.nodes.filter((node) => node[axis] === level).length,
      0
    )
  const level = count(end[axis]) > count(start[axis]) ? end[axis] : start[axis]
  // The first point can be there again where the contour ends.
  const isMoved = (node: PathNode) =>
    isSamePlace(node, start) || isSamePlace(node, end)
  return {
    ...path,
    nodes: nodes.map((node) =>
      isMoved(node) ? { ...node, [axis]: level } : node
    ),
  }
}

const cutOut = (cases: Case[]): Paths => {
  const right = cases.find(({ fault }) => !fault)
  return cases.map(({ layer, path, fault }) => {
    if (!fault) return path
    const turned = keepStroke(path, reverseNodes(path.nodes, path.closed))
    // Turned in one master only, it has to begin where it does in the others.
    return right
      ? alignPathsTo(
          { ...right.layer, paths: [right.path] },
          { ...layer, paths: [turned] }
        )?.[0]
      : turned
  })
}

const changePaths = (cases: Case[]): Paths => {
  const paths = cases.map(({ path }) => path)
  const { kind, nodeId } = cases[0]!.fault!
  const nodeIndex = paths[0]!.nodes.findIndex(({ id }) => id === nodeId)
  switch (kind) {
    case 'open': {
      const isTouching = cases.every(({ fault }) => fault!.isTouching)
      return paths.map((path) => closeContour(path, isTouching))
    }
    case 'doubledPoint':
      return mergeDoubledPoint(paths, nodeIndex)
    case 'spike':
      return cutSpike(paths, nodeIndex)
    case 'covered':
      return cutOut(cases)
    case 'nearLevel':
      return cases.map(straighten)
    default:
      return []
  }
}

const listDrawn = (path: PathData): Curve[] => {
  const contour = readContour(path)
  return (
    contour?.segments
      .flatMap((_, index) => listCurves(contour, index))
      .filter(
        ([start, ...rest]) => !rest.every((one) => isSamePlace(start!, one))
      ) ?? []
  )
}

const isSameTrip = (one: Curve[], other: Curve[], slack: number) =>
  one.length === other.length &&
  other.some((_, start) =>
    one.every((curve, index) => {
      const twin = other[(start + index) % other.length]!
      return (
        curve.length === twin.length &&
        curve.every((point, at) => distance(point, twin[at]!) <= slack)
      )
    })
  )

// Read back from the result, so that no slip in making it can get through.
const keepsShape = (
  { path, fault, layer }: Case,
  after: PathData,
  unit: number
) => {
  const slack = SAME_PLACE * 3
  const [before, now] = [listDrawn(path), listDrawn(after)]
  if (!fault) return after === path || isSameTrip(before, now, slack)
  // One line may have been added where something was closed.
  const isSameBut = (curves: Curve[]) =>
    isSameTrip(curves, now, slack) ||
    now.some(
      (curve, index) =>
        curve.length === 2 && isSameTrip(curves, now.toSpliced(index, 1), slack)
    )
  switch (fault.kind) {
    case 'open':
      return isSameBut(before)
    case 'doubledPoint':
      return isSameTrip(before, now, slack)
    case 'spike': {
      const tip = path.nodes.find(({ id }) => id === fault.nodeId)!
      return before.some((side, index) => {
        const next = (index + 1) % before.length
        return (
          side.length === 2 &&
          before[next]!.length === 2 &&
          isSamePlace(side[1]!, tip) &&
          isSameBut(before.filter((_, at) => at !== index && at !== next))
        )
      })
    }
    case 'nearLevel':
      return isSameTrip(before, now, Math.max(1, unit) + SAME_PLACE)
    case 'covered': {
      const turned = before.map((curve) => curve.toReversed()).toReversed()
      const hole = readShape(after, 0)
      const others = layer.paths.flatMap((other, index) =>
        other === path ? [] : (readShape(other, index) ?? [])
      )
      return (
        isSameTrip(turned, now, slack) &&
        hole !== null &&
        // Where two strokes cover it, it would still not be seen.
        walkAlong(hole, COVER_STRIDE * unit).every(
          (point) =>
            others.reduce((sum, one) => sum + windingAt(point, one), 0) +
              Math.sign(hole.area) ===
            0
        )
      )
    }
    default:
      return false
  }
}

const listWithout = (cases: Case[], index: number) =>
  cases.map(({ layer }) => layer.paths.toSpliced(index, 1))

// The same copy goes everywhere, though each master has its own reason.
const dropCopy = (cases: Case[]) => {
  const indexOf = ({ layer }: Case, id: string | null) =>
    layer.paths.findIndex((path) => path.id === id)
  const [open] = cases as [Case]
  const { keptPathId, pathId } = open.fault!
  const pair = [indexOf(open, pathId), indexOf(open, keptPathId)] as const
  const turnOf = ({ layer }: Case, index: number) =>
    Math.sign(readShape(layer.paths[index]!, index)?.area ?? 0)
  const isRight = (kept: number) =>
    cases.every(
      (one) =>
        turnOf(one, kept) === turnOf(open, kept) &&
        (!one.fault!.isCancelled ||
          turnOf(one, kept) ===
            turnOf(one, indexOf(one, one.fault!.keptPathId)))
    )
  if (isRight(pair[1])) return listWithout(cases, pair[0])
  return isRight(pair[0]) ? listWithout(cases, pair[1]) : null
}

const findPathIndex = ({ paths }: GlyphLayerData, { pathId }: OutlineFault) =>
  paths.findIndex(({ id }) => id === pathId)

// The paths of each master after the fix, the open one first. Null unless the
// fix does what it says in all of them and leaves them alike.
export const planOutlineFix = (
  layers: GlyphLayerData[],
  fault: OutlineFault,
  unitsPerEm: number
): PathData[][] | null => {
  const [open, ...others] = layers
  const pathIndex = open ? findPathIndex(open, fault) : -1
  if (!fault.canFix || pathIndex < 0) return null
  const cases = layers.map((layer): Case => {
    const own = findFaultAt(layer.paths, fault.spot, unitsPerEm)
    return { layer, path: layer.paths[pathIndex]!, fault: own }
  })
  const mayDiffer = fault.kind === 'nearLevel' || fault.kind === 'covered'
  const isEverywhere = cases.every((one) => one.fault?.canFix)
  if (!cases[0]!.fault || (!mayDiffer && !isEverywhere)) return null

  const results = (() => {
    if (fault.kind === 'doubledContour') return dropCopy(cases)
    if (fault.kind === 'scrap') {
      return cases.some(({ path }) => path.nodes.some(hasName))
        ? null
        : listWithout(cases, pathIndex)
    }
    const changed = changePaths(cases)
    const isKept = cases.every((one, index) => {
      const after = changed[index]
      return after && keepsShape(one, after, unitsPerEm / 1000)
    })
    return isKept
      ? cases.map(({ layer }, index) =>
          layer.paths.with(pathIndex, changed[index]!)
        )
      : null
  })()
  if (!results) return null

  const after = layers.map((layer, index) => ({
    ...layer,
    paths: results[index]!,
  }))
  const staysAlike = others.every(
    (layer, index) =>
      areLayersAlike(after[0]!, after[index + 1]!) &&
      (!haveCompatiblePaths(open!, layer) ||
        haveCompatiblePaths(after[0]!, after[index + 1]!))
  )
  return staysAlike ? results : null
}
