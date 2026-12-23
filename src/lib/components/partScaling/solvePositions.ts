import type { Rect } from '@/lib/components/componentAssembly'
import {
  type DetailShape,
  shapeDelta,
} from '@/lib/components/partScaling/details'
import { LeastSquares } from '@/lib/components/partScaling/leastSquares'
import {
  type Point,
  type Anchor,
  type Edge,
  type Span,
  type Outline,
  EPSILON,
  distance,
  placeAnchor,
  directionOf,
  faceNormal,
} from '@/lib/components/partScaling/outline'
import { blendByDirection } from '@/lib/components/partScaling/stems'

const WEIGHTS = {
  box: 2000,
  stem: 40,
  gap: 1,
  shape: 1,
  detail: 12,
  direction: 60,
  hold: 500,
}

const MAX_FLAT_SLOPE = 0.03

// Bars that only get wider must stay in line with those of other parts.
export const findHeldColumns = (
  { segments }: Outline,
  isAxisHeld: { x: boolean; y: boolean },
  minLength: number
): ReadonlySet<number> => {
  const held = new Set<number>()
  for (const { controls, length } of segments) {
    const [from, to] = controls as [Anchor, Anchor]
    if (controls.length > 2 || length < minLength) {
      continue
    }
    const dx = Math.abs(to.x - from.x)
    const dy = Math.abs(to.y - from.y)
    const nodes = [...from.nodes, ...to.nodes]
    if (isAxisHeld.x && dx <= dy * MAX_FLAT_SLOPE) {
      nodes.forEach((node) => held.add(node * 2))
    }
    if (isAxisHeld.y && dy <= dx * MAX_FLAT_SLOPE) {
      nodes.forEach((node) => held.add(node * 2 + 1))
    }
  }
  return held
}

const SMOOTH_TURN = 0.1

type Side = keyof Rect

export const SIDES: Side[] = ['xMin', 'xMax', 'yMin', 'yMax']

const axisOf = (side: Side) => (side.startsWith('x') ? 'x' : 'y')

// How far a point lies past a side, negative inside the box.
export const excessOf = (point: Point, side: Side, box: Rect) =>
  (point[axisOf(side)] - box[side]) * (side.endsWith('Max') ? 1 : -1)

export interface BoxPin {
  anchor: Anchor
  side: Side
}

export const findPins = (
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
export const solvePositions = (
  outline: Outline,
  stemSpans: Span[],
  gapSpans: Span[],
  base: Point[],
  targetBox: Rect,
  stemSize: number,
  stemFactor: Point,
  detailShapes: DetailShape[],
  anchorWeight: number,
  pins: BoxPin[],
  held: ReadonlySet<number>,
  sharedColumns: Int32Array
): Point[] => {
  const { nodeCount, segments } = outline
  // Both axes of a node lie side by side, which leaves the solver more zeros.
  const unknowns = new Map<number, number>()
  const unknownOf = Array.from(sharedColumns, (column) => {
    const unknown = unknowns.get(column) ?? unknowns.size
    unknowns.set(column, unknown)
    return unknown
  })
  const system = new LeastSquares(unknowns.size)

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
          columns.push(unknownOf[node * 2]!)
          factors.push(share * along.x)
        }
        if (along.y !== 0) {
          columns.push(unknownOf[node * 2 + 1]!)
          factors.push(share * along.y)
        }
      })
    push(to, 1)
    push(from, -1)
    system.add(columns, factors, target - offset, weight)
  }

  for (let index = 0; index < nodeCount * 2; index += 1) {
    system.add(
      [unknownOf[index]!],
      [1],
      0,
      held.has(index) ? WEIGHTS.hold : anchorWeight
    )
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
    const offset = axis === 'x' ? 0 : 1
    system.add(
      anchor.nodes.map((node) => unknownOf[node * 2 + offset]!),
      anchor.weights,
      targetBox[side] - placeAnchor(anchor, base)[axis],
      WEIGHTS.box
    )
  }

  const moves = system.solve()
  return base.map((point, index) => ({
    x: point.x + moves[unknownOf[index * 2]!]!,
    y: point.y + moves[unknownOf[index * 2 + 1]!]!,
  }))
}
