import type { PathData } from '@/domain'
import { reverseNodes } from '@/domain/glyphGeometry'
import { markDetails } from '@/lib/components/partScaling/details'
import {
  type Edge,
  type Outline,
  type Point,
  type Span,
  AXIS_ALIGNED,
  castRay,
  readOutline,
  windingAt,
} from '@/lib/components/partScaling/outline'
import {
  type StemWidths,
  countNodes,
  isStem,
  medianSize,
  stemWidthsOf,
} from '@/lib/components/partScaling/stems'
import { cross } from '@/lib/components/partWeight/vectors'

export interface PartWeight extends StemWidths {
  // Whether there are upright and level strokes to measure at all.
  has: { x: boolean; y: boolean }
}

export interface Reading {
  outline: Outline
  stemSpans: Span[]
  gapSpans: Span[]
  weight: PartWeight
  // Contours that were read the other way round.
  turned: Set<number>
}

// Each edge looks for the one facing it, so the time grows with the square.
const MAX_NODES = 1000

export const isTooLarge = (paths: PathData[]) => countNodes(paths) > MAX_NODES

const BESIDE = 0.25
const VOTERS = 9

const isInk = (edges: Edge[], { from, to, normal }: Edge, side: 1 | -1) =>
  windingAt(edges, {
    x: (from.x + to.x) / 2 + normal.x * side * BESIDE,
    y: (from.y + to.y) / 2 + normal.y * side * BESIDE,
  }) !== 0

// A contour drawn the wrong way round looks right by itself, but its ink is on
// the other side. Its longest edges tell.
const listTurned = ({ edges }: Outline): Set<number> => {
  const byPath = new Map<number, Edge[]>()
  for (const edge of edges) {
    const list = byPath.get(edge.path)
    if (list) list.push(edge)
    else byPath.set(edge.path, [edge])
  }
  const isTurned = (own: Edge[]) =>
    own
      .sort((left, right) => right.length - left.length)
      .slice(0, VOTERS)
      .reduce(
        (sum, edge) =>
          sum + Number(isInk(edges, edge, 1)) - Number(isInk(edges, edge, -1)),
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

export const alignedWith = (spans: Span[], axis: 'x' | 'y') =>
  spans.filter(({ edge }) => Math.abs(edge.normal[axis]) >= AXIS_ALIGNED)

const MIN_ACROSS = 0.8

// From one end of a stroke to the other there can be a stroke that crosses it
// halfway, but not everywhere. Only what is this wide next to the rest needs a
// look at more places.
const WIDE = 1.5
const HALFWAY = [0.5]
const BESIDE_HALFWAY = [0.25, 0.75]

// Thinner than any hairline: a bit where outlines overlap or double back.
const MIN_SIZE = 0.1

// How far the ink reaches on both sides of a point.
const measureInk = (edges: Edge[], { x, y }: Point, along: Point) => {
  const hits: Array<{ at: number; turn: number }> = []
  for (const { from, to } of edges) {
    const start = cross(along, { x: from.x - x, y: from.y - y })
    const end = cross(along, { x: to.x - x, y: to.y - y })
    if (start > 0 === end > 0) continue
    const share = start / (start - end)
    hits.push({
      at:
        (from.x + (to.x - from.x) * share - x) * along.x +
        (from.y + (to.y - from.y) * share - y) * along.y,
      turn: end > start ? 1 : -1,
    })
  }
  const reach = (side: 1 | -1) => {
    const beyond = hits
      .filter(({ at }) => at * side > 0)
      .sort((left, right) => (left.at - right.at) * side)
    let depth = beyond.reduce((sum, { turn }) => sum + turn, 0)
    for (const { at, turn } of beyond) {
      if (depth === 0) return 0
      depth -= turn
      if (depth === 0) return Math.abs(at)
    }
    return 0
  }
  return reach(1) + reach(-1)
}

// The ends of a stroke face each other as well, but there the ink is less wide
// than it is long.
const isAcross = (
  edges: Edge[],
  { edge, start, end, size }: Span,
  places: number[]
) => {
  const along = { x: -edge.normal.y, y: edge.normal.x }
  return places.every((share) => {
    const place = {
      x: start.x + (end.x - start.x) * share,
      y: start.y + (end.y - start.y) * share,
    }
    return measureInk(edges, place, along) >= size * MIN_ACROSS
  })
}

export const sideLengthOf = (spans: Span[]) =>
  spans.reduce((sum, { edge }) => sum + edge.length, 0)

const measureStems = (edges: Edge[], measured: Edge[]) => {
  const spans = measured
    .filter((edge) => !isInk(edges, edge, 1))
    .flatMap((edge) => castRay(edges, edge, -1) ?? [])
    .filter((span) => isAcross(edges, span, HALFWAY))
  const usual = medianSize(spans) ?? 0
  const inkSpans = spans.filter(({ size }) => size >= usual * MIN_SIZE)
  const sure = inkSpans.filter(
    (span) => span.size <= usual * WIDE || isAcross(edges, span, BESIDE_HALFWAY)
  )
  const rough = stemWidthsOf(sure)
  if (!rough) return null
  const isRoughStem = (span: Span) => isStem(span, rough)
  const all = medianSize(sure.filter(isRoughStem)) ?? rough.x
  const own = {
    x: medianSize(alignedWith(sure, 'x').filter(isRoughStem)),
    y: medianSize(alignedWith(sure, 'y').filter(isRoughStem)),
  }
  const stems = { x: own.x ?? own.y ?? all, y: own.y ?? own.x ?? all }
  const share = measured.length / edges.length
  const hasAxis = (axis: 'x' | 'y') =>
    sideLengthOf(
      alignedWith(sure, axis).filter((span) => isStem(span, stems))
    ) >
    // Both sides of a stroke longer than it is wide.
    2 * stems[axis] * share
  const has = { x: hasAxis('x'), y: hasAxis('y') }
  // A direction without strokes has no weight of its own.
  const shared = has.x ? stems.x : has.y ? stems.y : all
  const weight = {
    x: has.x ? stems.x : shared,
    y: has.y ? stems.y : shared,
    has,
  }
  const stemSpans = inkSpans.filter((span) => isStem(span, weight))
  return { stemSpans, weight }
}

export const readWeight = (drawn: PathData[]): Reading | null => {
  const { outline, turned } = readTurned(drawn)
  const measured = measureStems(outline.edges, outline.edges)
  if (!measured) return null
  const { weight, stemSpans } = measured
  markDetails(outline, stemSpans, Math.max(weight.x, weight.y))
  const gapSpans = outline.edges.flatMap(
    (edge) => castRay(outline.edges, edge, 1) ?? []
  )
  return { outline, turned, gapSpans, ...measured }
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
