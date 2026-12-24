// Gives a part another stroke weight. Strokes stay where they are, the part
// keeps its outer size and every node stays.

import type { PathData } from '@/domain'
import { reverseNodes } from '@/domain/glyphGeometry'
import {
  areasOf,
  findCrossings,
  hasNewCrossing,
  measureSpans,
} from '@/lib/components/partScaling/checks'
import {
  type Edge,
  type Outline,
  type Point,
  type Span,
  AXIS_ALIGNED,
  castRay,
  faceNormal,
  placeAnchor,
  readOutline,
  windingAt,
} from '@/lib/components/partScaling/outline'
import {
  type StemWidths,
  blendByDirection,
  countNodes,
  isStem,
  medianSize,
  stemWidthsOf,
} from '@/lib/components/partScaling/stems'
import {
  type EndShares,
  moveSides,
} from '@/lib/components/partWeight/moveSides'

// Strokes that come too close are only told of, as that can be what is wanted.
export type WeightIssue = 'noRoom' | 'uneven' | 'tooLarge' | 'tight'

export interface PartWeight extends StemWidths {
  // Whether there are upright and level strokes to measure at all.
  has: { x: boolean; y: boolean }
}

interface Reading {
  outline: Outline
  stemSpans: Span[]
  weight: PartWeight
  // Contours that were read the other way round.
  turned: Set<number>
}

// Each edge looks for the one facing it, so the time grows with the square.
const MAX_NODES = 1000

export const isTooLarge = (paths: PathData[]) => countNodes(paths) > MAX_NODES

const BESIDE = 0.25
const VOTERS = 9

// A contour drawn the wrong way round looks right by itself, but its ink is on
// the other side. Its longest edges tell.
const listTurned = ({ edges }: Outline): Set<number> => {
  const byPath = new Map<number, Edge[]>()
  for (const edge of edges) {
    const list = byPath.get(edge.path)
    if (list) list.push(edge)
    else byPath.set(edge.path, [edge])
  }
  const isInk = ({ from, to, normal }: Edge, side: 1 | -1) =>
    windingAt(edges, {
      x: (from.x + to.x) / 2 + normal.x * side * BESIDE,
      y: (from.y + to.y) / 2 + normal.y * side * BESIDE,
    }) !== 0
  const isTurned = (own: Edge[]) =>
    own
      .sort((left, right) => right.length - left.length)
      .slice(0, VOTERS)
      .reduce(
        (sum, edge) => sum + Number(isInk(edge, 1)) - Number(isInk(edge, -1)),
        0
      ) > 0
  return new Set(
    [...byPath].flatMap(([path, own]) => (isTurned(own) ? [path] : []))
  )
}

const readTurned = (drawn: PathData[]) => {
  const turned = listTurned(readOutline(drawn))
  const outline = readOutline(
    drawn.map((path, index) =>
      turned.has(index)
        ? { ...path, nodes: reverseNodes(path.nodes, true) }
        : path
    )
  )
  return { outline, turned }
}

const alignedWith = (spans: Span[], axis: 'x' | 'y') =>
  spans.filter(({ edge }) => Math.abs(edge.normal[axis]) >= AXIS_ALIGNED)

const measureStems = (edges: Edge[], measured: Edge[]) => {
  const inkSpans = measured.flatMap((edge) => castRay(edges, edge, -1) ?? [])
  const rough = stemWidthsOf(inkSpans)
  if (!rough) return null
  const isRoughStem = (span: Span) => isStem(span, rough)
  // The long sides of strokes count as well at first, and in a narrow part
  // there are more of them.
  const stems = {
    x: medianSize(alignedWith(inkSpans, 'x').filter(isRoughStem)) ?? rough.x,
    y: medianSize(alignedWith(inkSpans, 'y').filter(isRoughStem)) ?? rough.y,
  }
  const stemSpans = inkSpans.filter((span) => isStem(span, stems))
  const lengthOf = (spans: Edge[]) =>
    spans.reduce((sum, { length }) => sum + length, 0)
  const share = lengthOf(measured) / lengthOf(edges)
  const hasAxis = (axis: 'x' | 'y') =>
    lengthOf(alignedWith(stemSpans, axis).map(({ edge }) => edge)) >
    // Both sides of a stroke longer than it is wide.
    2 * stems[axis] * share
  const weight = { ...stems, has: { x: hasAxis('x'), y: hasAxis('y') } }
  return { stemSpans, weight }
}

const read = (drawn: PathData[]): Reading | null => {
  const { outline, turned } = readTurned(drawn)
  const measured = measureStems(outline.edges, outline.edges)
  return measured && { outline, turned, ...measured }
}

// Enough for a number, which is measured again whenever a point is dragged.
const MEASURED_EDGES = 500

export const measurePartWeight = (paths: PathData[]): PartWeight | null => {
  if (isTooLarge(paths)) return null
  const { edges } = readTurned(paths).outline
  const step = Math.ceil(edges.length / MEASURED_EDGES)
  const measured = edges.filter((_, index) => index % step === 0)
  return measureStems(edges, measured)?.weight ?? null
}

const SHARE_RANGE = { min: 0.1, max: 1.25 }

// Thin tails and hairlines change by less than the body of a stroke.
const listShares = ({ outline, stemSpans, weight }: Reading): EndShares[] => {
  const spansOf = new Map<number, Span[]>()
  for (const span of stemSpans) {
    const { segment } = span.edge
    spansOf.set(segment, [...(spansOf.get(segment) ?? []), span])
  }
  const shareOf = ({ size, edge }: Span) =>
    Math.min(
      SHARE_RANGE.max,
      Math.max(
        SHARE_RANGE.min,
        size / blendByDirection(edge.normal, weight.x, weight.y)
      )
    )
  return outline.segments.map((_, index) => {
    const spans = spansOf.get(index)
    return spans ? [shareOf(spans[0]!), shareOf(spans.at(-1)!)] : [1, 1]
  })
}

// A stroke on its own fills its box, which then has to give way.
const MAX_STEM_SHARE = 0.8

interface AxisChange {
  growth: number
  scale: number
  // The middle of the box, which stays.
  middle: number
}

const planAxis = (
  low: number,
  high: number,
  weight: number,
  factor: number
): AxisChange => {
  const size = high - low
  const middle = (low + high) / 2
  const share = weight / size
  const growth = weight * (factor - 1)
  if (size === 0 || share > MAX_STEM_SHARE) return { growth, scale: 1, middle }
  // Pressing the part into its box again takes some of the weight away.
  const needed = growth / (1 - share)
  return { growth: needed, scale: (size - needed) / size, middle }
}

const place = (
  { outline, weight }: Reading,
  shares: EndShares[],
  factor: Point
): Point[] => {
  const { xMin, xMax, yMin, yMax } = outline.bounds
  const x = planAxis(xMin, xMax, weight.x, factor.x)
  const y = planAxis(yMin, yMax, weight.y, factor.y)
  const press = (point: Point): Point => ({
    x: x.middle + (point.x - x.middle) * x.scale,
    y: y.middle + (point.y - y.middle) * y.scale,
  })
  const pressed: Outline = {
    ...outline,
    points: outline.points.map(press),
    segments: outline.segments.map((segment) => ({
      ...segment,
      controls: segment.controls.map((control) => ({
        ...control,
        ...press(control),
      })),
    })),
  }
  return moveSides(pressed, shares, { x: x.growth, y: y.growth })
}

const placeEdges = (edges: Edge[], positions: Point[]) =>
  edges.map(({ path, segment, from, to }) => ({
    path,
    segment,
    from: placeAnchor(from, positions),
    to: placeAnchor(to, positions),
  }))

type PlacedEdges = ReturnType<typeof placeEdges>

const rangeOf = (placed: PlacedEdges, axis: 'x' | 'y') => {
  let [low, high] = [Infinity, -Infinity]
  for (const { to } of placed) {
    low = Math.min(low, to[axis])
    high = Math.max(high, to[axis])
  }
  return { low, high }
}

// Curves and sharp corners end up a bit off the box.
const fitBox = ({ outline, weight }: Reading, points: Point[]): Point[] => {
  const placed = placeEdges(outline.edges, points)
  const { bounds } = outline
  const fitAxis = (axis: 'x' | 'y', low: number, high: number) => {
    const now = rangeOf(placed, axis)
    const isAlone = weight[axis] > MAX_STEM_SHARE * (high - low)
    if (isAlone || now.high - now.low < 1) return (value: number) => value
    const scale = (high - low) / (now.high - now.low)
    return (value: number) => low + (value - now.low) * scale
  }
  const toX = fitAxis('x', bounds.xMin, bounds.xMax)
  const toY = fitAxis('y', bounds.yMin, bounds.yMax)
  return points.map(({ x, y }) => ({ x: toX(x), y: toY(y) }))
}

const openingOf = ({ edge, start, end }: Span, positions: Point[]) => {
  const along = faceNormal(edge, positions)
  const from = placeAnchor(start, positions)
  const to = placeAnchor(end, positions)
  return (to.x - from.x) * along.x + (to.y - from.y) * along.y
}

// How much of the smaller of a counter and half a stroke has to stay open.
const TIGHT = 0.35

// The length of the sides of counters that may close, for each stem width.
const MAX_FILLED = 2

// Strokes this close, for each stem width, nearly touch already.
const SLIVER = 0.35

// How far strokes may start to overlap, for each stem width.
const MAX_OVERLAP = 0.15
const MAX_UNEVEN_SHARE = 0.15

// Next to the square of a stroke's width. A few units come from corners that
// were not quite closed.
const TURNED = { usual: 0.02, most: 0.1 }

const SCAN_STEP = 2

// The area where the outline runs the wrong way round, as a counter does that
// comes out of its stroke.
const measureTurnedInk = (edges: Array<{ from: Point; to: Point }>) => {
  const doubleArea = edges.reduce(
    (sum, { from, to }) => sum + from.x * to.y - to.x * from.y,
    0
  )
  const rows = new Map<number, Array<{ x: number; turn: number }>>()
  for (const { from, to } of edges) {
    const [low, high] = from.y < to.y ? [from, to] : [to, from]
    const turn = (to.y > from.y ? -1 : 1) * Math.sign(doubleArea)
    for (
      let row = Math.ceil(low.y / SCAN_STEP - 0.5);
      (row + 0.5) * SCAN_STEP < high.y;
      row += 1
    ) {
      const share = ((row + 0.5) * SCAN_STEP - low.y) / (high.y - low.y)
      const hits = rows.get(row) ?? []
      hits.push({ x: low.x + (high.x - low.x) * share, turn })
      rows.set(row, hits)
    }
  }
  let area = 0
  for (const hits of rows.values()) {
    hits.sort((left, right) => left.x - right.x)
    let winding = 0
    hits.forEach(({ x, turn }, index) => {
      winding += turn
      if (winding < 0) area += (hits[index + 1]!.x - x) * SCAN_STEP
    })
  }
  return area
}

const findIssue = (
  { outline, stemSpans, weight }: Reading,
  positions: Point[],
  factor: Point
): WeightIssue | null => {
  const { edges } = outline
  const placed = placeEdges(edges, positions)
  const stemSize = Math.max(weight.x, weight.y)
  const areas = areasOf(edges)
  const isFlipped = [...areasOf(placed)].some(
    ([path, area]) => areas.get(path) !== 0 && area * areas.get(path)! <= 0
  )
  const crossings = findCrossings(edges)
  const gaps = edges.flatMap((edge) => {
    const span = castRay(edges, edge, 1)
    if (!span) return []
    const least = Math.min(span.size, stemSize / 2)
    const share = openingOf(span, positions) / least
    return [{ share, length: edge.length, size: span.size }]
  })
  const lengthBelow = (least: number, minSize = 0) =>
    gaps.reduce(
      (sum, { share, length, size }) =>
        share < least && size >= minSize ? sum + length : sum,
      0
    )
  const turned = measureTurnedInk(placed) - measureTurnedInk(edges)
  const usual = stemSize * stemSize
  if (isFlipped || turned > usual * TURNED.most) return 'noRoom'
  const { unevenShare } = measureSpans(
    stemSpans,
    [],
    outline.points,
    positions,
    factor
  )
  if (unevenShare > MAX_UNEVEN_SHARE) return 'uneven'
  if (lengthBelow(0, stemSize * SLIVER) > stemSize * MAX_FILLED) {
    return 'noRoom'
  }
  // Where two strokes meet, more weight always fills a bit between them.
  return lengthBelow(TIGHT) > stemSize / 2 ||
    turned > usual * TURNED.usual ||
    hasNewCrossing(placed, crossings, stemSize * MAX_OVERLAP)
    ? 'tight'
    : null
}

const withPositions = (
  paths: PathData[],
  positions: Point[],
  turned: Set<number>
): PathData[] => {
  let first = 0
  return paths.map((path, index) => {
    const places = positions.slice(first, (first += path.nodes.length))
    if (turned.has(index)) places.reverse()
    return {
      ...path,
      nodes: path.nodes.map((node, at) => ({ ...node, ...places[at]! })),
    }
  })
}

// All paths have to be closed.
export const changePartWeight = (
  paths: PathData[],
  factor: Point
): { paths: PathData[]; issue: WeightIssue | null } => {
  if (isTooLarge(paths)) return { paths, issue: 'tooLarge' }
  const reading = read(paths)
  if (!reading) return { paths, issue: 'uneven' }
  if (factor.x === 1 && factor.y === 1) return { paths, issue: null }
  const shares = listShares(reading)
  const positions = fitBox(reading, place(reading, shares, factor)).map(
    // Adding zero turns -0 into 0.
    ({ x, y }) => ({ x: Math.round(x) + 0, y: Math.round(y) + 0 })
  )
  return {
    paths: withPositions(paths, positions, reading.turned),
    issue: findIssue(reading, positions, factor),
  }
}

export type WeightTarget = Partial<StemWidths>

// A direction without strokes to measure changes along with the other one.
export const factorOf = (
  weight: PartWeight,
  target: WeightTarget
): Point | null => {
  const ratioOf = (axis: 'x' | 'y') =>
    target[axis] === undefined ? undefined : target[axis] / weight[axis]
  const [x, y] = [ratioOf('x'), ratioOf('y')]
  if (x === undefined && y === undefined) return null
  return {
    x: x ?? (weight.has.x ? 1 : y!),
    y: y ?? (weight.has.y ? 1 : x!),
  }
}
