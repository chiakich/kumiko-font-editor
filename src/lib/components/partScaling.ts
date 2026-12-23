// Resizes a part while its strokes keep their drawn weight. Every node stays,
// so the outline structure is the same before and after.

import { type PathData } from '@/domain'
import type { Rect } from '@/lib/components/componentAssembly'
import { buildAxisWarp } from '@/lib/components/partScaling/axisWarp'
import {
  findCrossings,
  hasNewCrossing,
  areasOf,
  measureSpans,
} from '@/lib/components/partScaling/checks'
import {
  markDetails,
  shapeDetails,
  measureDetails,
} from '@/lib/components/partScaling/details'
import {
  type Point,
  type Anchor,
  type Edge,
  readOutline,
  castRay,
  placeAnchor,
} from '@/lib/components/partScaling/outline'
import {
  SIDES,
  excessOf,
  type BoxPin,
  findHeldColumns,
  findPins,
  solvePositions,
} from '@/lib/components/partScaling/solvePositions'
import { findSharedColumns } from '@/lib/components/partScaling/straightLines'
import {
  type StemWidths,
  countNodes,
  stemWidthsOf,
  isStem,
} from '@/lib/components/partScaling/stems'

export type PartScalingIssue =
  | 'empty'
  | 'invalidBox'
  | 'openPath'
  | 'tooManyNodes'
  | 'manyNodes'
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
  // Keeps bars at their height when only the width changes, and the reverse.
  holdsUnscaledAxis?: boolean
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

const MAX_UNEVEN_SHARE = 0.15

const MIN_COUNTER = 0.35

const MAX_DISTORTED_SHARE = 0.2

const MIN_STEM_SHARE = 0.85

const MAX_PIN_ROUNDS = 5

// How far strokes may start to overlap, for each stem width.
const MAX_OVERLAP = 0.15

// Solving grows with the cube of this; most outlines of this size take 0.1 s.
const MAX_SOLVED_NODES = 500
const MAX_NODES = 2000

const ANCHOR_WEIGHTS = [0.05, 2, 20]

const RATIO_RANGE = { min: 0.5, max: 2 }

const isValidBox = (box: Rect) =>
  Object.values(box).every(Number.isFinite) &&
  box.xMax > box.xMin &&
  box.yMax > box.yMin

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
  if (countNodes(paths) > MAX_NODES) {
    return unchanged('tooManyNodes')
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
  const isHeld = (ratio: number, factor: number) =>
    Boolean(options.holdsUnscaledAxis) &&
    Math.abs(ratio - 1) < 0.001 &&
    factor === 1
  const held = findHeldColumns(
    outline,
    { x: isHeld(scale.x, stemFactor.x), y: isHeld(scale.y, stemFactor.y) },
    stemSize / 2
  )
  const sharedColumns = findSharedColumns(outline, stemSize)
  const isSolved = countNodes(paths) <= MAX_SOLVED_NODES
  if (!isSolved) {
    issues.add('manyNodes')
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
      isCrossing: hasNewCrossing(placed, wasCrossing, stemSize * MAX_OVERLAP),
      // A stray line has no area to begin with.
      isFlipped: [...areasOf(placed)].some(
        ([path, area]) =>
          areasBefore.get(path) !== 0 && area * areasBefore.get(path)! <= 0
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
  for (const anchorWeight of isSolved ? ANCHOR_WEIGHTS : []) {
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
        pins,
        held,
        sharedColumns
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
