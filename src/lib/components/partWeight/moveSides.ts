import {
  type Anchor,
  type Outline,
  type Point,
  type Segment,
  EPSILON,
  directionOf,
  distance,
} from '@/lib/components/partScaling/outline'
import { LeastSquares } from '@/lib/components/partScaling/leastSquares'
import { blendByDirection } from '@/lib/components/partScaling/stems'
import { findSharedColumns } from '@/lib/components/partScaling/straightLines'
import { cross, dot, minus, turnTo } from '@/lib/components/partWeight/vectors'

// How thick the stroke is at both ends of a segment, next to the usual weight.
// Null where no stroke runs along it, as at the end of one.
export type EndShares = readonly [start: number, end: number] | null

export interface SideMoves {
  shares: EndShares[]
  // How much thicker upright and level strokes get.
  growth: Point
  // The same for the ends of strokes.
  endGrowth: Point
  // How much thicker upright and level strokes should be, and how much smaller
  // everything was made for it before.
  factor: Point
  pressed: Point
  // Whether both directions change alike, but for small corrections.
  isAlike: boolean
  // How much they keep their shape.
  detailWeight: number
  stemSize: number
}

// Sides that nearly run on into each other have no corner to look for.
const MIN_TURN = 0.2

const WEIGHTS = {
  // Joints go where their sides meet unless something speaks against it.
  joint: 0.05,
  line: 4,
  curve: 1,
  end: 0.1,
  tilt: 4,
  kept: 8,
}

// A segment shorter than this share of what it was is about to turn round.
const MIN_LEFT = 0.3

// Traced outlines have bits this long next to a stroke that only move along.
const MAX_BIT = 1 / 30
const MAX_TURN = Math.cos((25 * Math.PI) / 180)
const MAX_ROUNDS = 6

const MIN_INNER_TURN = 30
// The length of a round end next to the width of its stroke.
const MAX_BURIED = 0.75

const add = (a: Point, b: Point) => ({ x: a.x + b.x, y: a.y + b.y })
const times = (a: Point, by: number) => ({ x: a.x * by, y: a.y * by })
const mix = (a: Point, b: Point, share: number) => ({
  x: a.x + (b.x - a.x) * share,
  y: a.y + (b.y - a.y) * share,
})

const directionAtStart = (points: Point[]): Point => {
  for (const point of points.slice(1)) {
    const direction = directionOf(points[0]!, point)
    if (direction) return direction
  }
  return { x: 1, y: 0 }
}

const directionAtEnd = (points: Point[]): Point =>
  times(directionAtStart(points.toReversed()), -1)

interface Side {
  direction: Point
  // Points out of the ink.
  normal: Point
  distance: number
}

const readSides = (
  { controls }: Segment,
  shares: EndShares,
  { growth, endGrowth }: SideMoves,
  right: 1 | -1
): readonly [Side, Side] => {
  const by = shares ? growth : endGrowth
  const isStraight = controls.length === 2
  const mean = shares ? (shares[0] + shares[1]) / 2 : 1
  return [directionAtStart(controls), directionAtEnd(controls)].map(
    (direction, end): Side => {
      const normal = { x: direction.y * right, y: -direction.x * right }
      const share = isStraight || !shares ? mean : shares[end]!
      return {
        direction,
        normal,
        distance: (blendByDirection(normal, by.x, by.y) / 2) * share,
      }
    }
  ) as [Side, Side]
}

// How far a joint moves so that it stays on both sides.
const meet = (into: Side, out: Side): Point => {
  const [before, after] = [into, out].map(({ normal, distance }) =>
    times(normal, distance)
  ) as [Point, Point]
  const turn = cross(into.direction, out.direction)
  if (Math.abs(turn) < MIN_TURN) return mix(before, after, 0.5)
  const reach = cross(minus(after, before), out.direction) / turn
  return add(before, times(into.direction, reach))
}

// Keeps the shape of a curve on its new ends.
const turnAlong = (
  handle: Point,
  [from, to]: [Point, Point],
  [start, end]: [Point, Point]
): Point => {
  const [chord, moved, reach] = [
    minus(to, from),
    minus(end, start),
    minus(handle, from),
  ]
  const square = dot(chord, chord)
  if (square === 0) return add(start, reach)
  const [along, across] = [
    dot(chord, reach) / square,
    cross(chord, reach) / square,
  ]
  return add(start, {
    x: moved.x * along - moved.y * across,
    y: moved.y * along + moved.x * across,
  })
}

// Where a handle goes when the ends of its curve move and its tangent stays.
const placeHandles = (controls: Point[], start: Point, end: Point): Point[] => {
  const [from, to] = [controls[0]!, controls.at(-1)!]
  const handles = controls.slice(1, -1)
  const moved = minus(end, start)
  if (handles.length === 1) {
    const [into, out] = [directionAtStart(controls), directionAtEnd(controls)]
    const turn = cross(into, out)
    const [ahead, back] = [cross(moved, out) / turn, cross(into, moved) / turn]
    // Past either end of the curve it would give a hook.
    return Math.abs(turn) >= MIN_TURN && ahead > 0 && back > 0
      ? [add(start, times(into, ahead))]
      : [turnAlong(handles[0]!, [from, to], [start, end])]
  }
  const chord = minus(to, from)
  const length = Math.hypot(chord.x, chord.y)
  const scale = length > 0 ? Math.hypot(moved.x, moved.y) / length : 0
  return handles.map((handle, at) => {
    const [anchor, place] = at === 0 ? [from, start] : [to, end]
    const reach = minus(handle, anchor)
    const along = dot(chord, reach)
    const isAlong =
      Math.abs(along) > MIN_TURN * length * Math.hypot(reach.x, reach.y)
    const by = isAlong ? Math.max(0, dot(moved, reach) / along) : scale
    return add(place, times(reach, by))
  })
}

// Nodes of upright and level lines share a column, so those stay straight.
const findColumns = (outline: Outline, stemSize: number) => {
  const shared = findSharedColumns(outline, stemSize)
  const known = new Map<number, number>()
  const unknownOf = (column: number) => {
    const unknown = known.get(column) ?? known.size
    known.set(column, unknown)
    return unknown
  }
  const columns = outline.segments.map(({ controls }, index) => {
    const { nodes } = controls[0]!
    const columnOf = (offset: 0 | 1) =>
      nodes.length === 1
        ? shared[nodes[0]! * 2 + offset]!
        : shared.length + index * 2 + offset
    return { x: unknownOf(columnOf(0)), y: unknownOf(columnOf(1)) }
  })
  return { columns, count: known.size }
}

const listFollowers = (segments: Segment[]) => {
  const next = segments.map((_, index) => index + 1)
  let first = 0
  segments.forEach(({ path }, index) => {
    if (segments[index + 1]?.path !== path) {
      next[index] = first
      first = index + 1
    }
  })
  return next
}

// Which segments keep their shape. The round end of a stroke that runs into
// another one does and goes along with the side it comes out of.
const listShaped = (
  segments: Segment[],
  sides: Array<readonly [Side, Side]>,
  next: number[],
  stemSize: number,
  right: 1 | -1
) => {
  const isShaped = segments.map(({ isDetail }) => isDetail)
  const previous: number[] = []
  next.forEach((after, index) => (previous[after] = index))
  const isRound = (index: number) => {
    const [start, end] = sides[index]!
    return (
      segments[index]!.controls.length > 2 &&
      cross(start.direction, end.direction) * right > 0
    )
  }
  const markEnd = (first: number, step: number[]) => {
    let length = 0
    for (let at = first; isRound(at); at = step[at]!) {
      length += segments[at]!.length
      if (length > stemSize * MAX_BURIED) return
      isShaped[at] = true
    }
  }
  segments.forEach((_, index) => {
    const after = next[index]!
    const turn = turnTo(sides[index]![1].direction, sides[after]![0].direction)
    if (turn * right > -MIN_INNER_TURN) return
    markEnd(index, previous)
    markEnd(after, next)
  })
  return isShaped
}

// How much terminals and corners grow: as much as the stroke that they end,
// which is as wide as they are from one side to the other.
const listDetailScales = (
  segments: Segment[],
  isShaped: boolean[],
  next: number[],
  { factor, pressed, isAlike }: SideMoves
): Point[] => {
  const scaleBy = (by: number) => ({ x: by / pressed.x, y: by / pressed.y })
  const usual = scaleBy(Math.sqrt(factor.x * factor.y))
  const scales = segments.map(() => usual)
  if (isAlike) return scales
  const isFirst = [...isShaped]
  next.forEach((after, index) => {
    if (isShaped[index]) isFirst[after] = false
  })
  isFirst.forEach((starts, first) => {
    if (!starts) return
    const run = [first]
    for (let at = next[first]!; isShaped[at]; at = next[at]!) run.push(at)
    const across = directionOf(
      segments[first]!.controls[0]!,
      segments[run.at(-1)!]!.controls.at(-1)!
    )
    if (!across) return
    const scale = scaleBy(blendByDirection(across, factor.x, factor.y))
    for (const index of run) scales[index] = scale
  })
  return scales
}

const solveJoints = (
  outline: Outline,
  moves: SideMoves,
  right: 1 | -1
): Point[] => {
  const { segments } = outline
  const { shares, stemSize, factor, pressed } = moves
  const next = listFollowers(segments)
  const { columns, count } = findColumns(outline, stemSize)
  const sides = segments.map((segment, index) =>
    readSides(segment, shares[index]!, moves, right)
  )
  // Thicker strokes cover their joints, and a stiff end only gives a tip there.
  const isThicker =
    Math.sqrt(factor.x * factor.y) > Math.min(pressed.x, pressed.y)
  const shaped = isThicker
    ? segments.map(({ isDetail }) => isDetail)
    : listShaped(segments, sides, next, stemSize, right)
  const scales = listDetailScales(segments, shaped, next, moves)
  const starts = segments.map(({ controls }) => controls[0]!)
  const chords = starts.map((start, index) =>
    minus(starts[next[index]!]!, start)
  )
  // Those that got too short, and what has to be left of them.
  const kept = new Map<number, Point>()
  const solve = () => {
    const system = new LeastSquares(count)
    const pull = (joint: number, along: Point, to: number, weight: number) =>
      system.add(
        [columns[joint]!.x, columns[joint]!.y],
        [along.x, along.y],
        to,
        weight
      )
    const pullChord = (
      index: number,
      along: Point,
      to: number,
      weight: number
    ) => {
      const [from, end] = [columns[index]!, columns[next[index]!]!]
      system.add(
        [end.x, end.y, from.x, from.y],
        [along.x, along.y, -along.x, -along.y],
        to - dot(chords[index]!, along),
        weight
      )
    }
    const pullShape = (index: number, wanted: Point, weight: number) => {
      pullChord(index, { x: 1, y: 0 }, wanted.x, weight)
      pullChord(index, { x: 0, y: 1 }, wanted.y, weight)
    }
    segments.forEach(({ controls, length }, index) => {
      const after = next[index]!
      const [start, end] = sides[index]!
      const isStraight = controls.length === 2
      const weight =
        Math.min(1, length / stemSize) *
        (shaped[index] || !shares[index]
          ? WEIGHTS.end
          : isStraight
            ? WEIGHTS.line
            : WEIGHTS.curve)
      pull(index, start.normal, start.distance, weight)
      pull(after, end.normal, end.distance, weight)
      const corner = meet(end, sides[after]![0])
      pull(after, { x: 1, y: 0 }, corner.x, WEIGHTS.joint)
      pull(after, { x: 0, y: 1 }, corner.y, WEIGHTS.joint)
      const chord = chords[index]!
      if (shaped[index]) {
        pullShape(
          index,
          { x: chord.x * scales[index]!.x, y: chord.y * scales[index]!.y },
          moves.detailWeight
        )
      }
      if (isStraight) {
        pullChord(
          index,
          start.normal,
          0,
          WEIGHTS.tilt * Math.min(1, stemSize / length)
        )
      }
      const left = kept.get(index)
      if (left) pullShape(index, left, WEIGHTS.kept)
    })
    const solved = system.solve()
    return starts.map((start, index) =>
      add(start, {
        x: solved[columns[index]!.x]!,
        y: solved[columns[index]!.y]!,
      })
    )
  }
  for (let round = 1; ; round += 1) {
    const joints = solve()
    if (round === MAX_ROUNDS) return joints
    const known = kept.size
    chords.forEach((chord, index) => {
      const scale = scales[index]!
      const least = MIN_LEFT * Math.min(1, scale.x, scale.y)
      const now = minus(joints[next[index]!]!, joints[index]!)
      const along = dot(now, chord)
      const length = Math.hypot(chord.x, chord.y)
      if (
        along < least * length * length ||
        along < MAX_TURN * length * Math.hypot(now.x, now.y)
      ) {
        kept.set(index, times(chord, Math.min(1, least * 2)))
      }
    })
    if (kept.size === known) return joints
  }
}

// Moves both sides of all strokes, each by half of `growth`, so that strokes
// stay where they are. Gives the new place of each node.
export const moveSides = (drawn: Outline, moves: SideMoves): Point[] => {
  const kept = drawn.segments.flatMap((segment, index) =>
    segment.length > Math.max(EPSILON, moves.stemSize * MAX_BIT)
      ? [{ segment, share: moves.shares[index]! }]
      : []
  )
  const outline = { ...drawn, segments: kept.map(({ segment }) => segment) }
  const shares = kept.map(({ share }) => share)
  const { points, segments, edges } = outline
  const { from, to, normal } = edges[0]!
  const right = cross(normal, minus(to, from)) > 0 ? 1 : -1
  const placed: Array<Point | undefined> = points.map(() => undefined)
  const place = ({ nodes }: Anchor, { x, y }: Point) => {
    // A point halfway between two handles follows from them.
    if (nodes.length === 1) placed[nodes[0]!] = { x, y }
  }
  const joints = solveJoints(outline, { ...moves, shares }, right)
  const next = listFollowers(segments)
  segments.forEach(({ controls }, index) => {
    const start = joints[index]!
    const after = next[index]!
    // Two nodes can lie on the same joint.
    const [last, first] = [controls.at(-1)!, segments[after]!.controls[0]!]
    const end = add(joints[after]!, minus(last, first))
    place(controls[0]!, start)
    place(last, end)
    placeHandles(controls, start, end).forEach((handle, at) =>
      place(controls[at + 1]!, handle)
    )
  })
  const follow = (index: number): Point => {
    const at = placed.reduce<number | null>(
      (best, point, other) =>
        point &&
        (best === null ||
          distance(points[other]!, points[index]!) <
            distance(points[best]!, points[index]!))
          ? other
          : best,
      null
    )
    return at === null
      ? points[index]!
      : add(placed[at]!, minus(points[index]!, points[at]!))
  }
  return placed.map((point, index) => point ?? follow(index))
}
