import {
  type Anchor,
  type Outline,
  type Point,
  type Segment,
  directionOf,
} from '@/lib/components/partScaling/outline'
import { blendByDirection } from '@/lib/components/partScaling/stems'

// How far a sharp corner may move for each unit that its sides move.
const MAX_MITER = 3

// Sides that nearly run on into each other have no corner to look for.
const MIN_TURN = 0.2

// How thick the stroke is at both ends of a segment, next to the usual weight.
export type EndShares = readonly [start: number, end: number]

interface Side {
  through: Point
  direction: Point
  share: number
}

const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x
const add = (a: Point, b: Point) => ({ x: a.x + b.x, y: a.y + b.y })
const minus = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y })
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

const directionAtEnd = (points: Point[]): Point => {
  const { x, y } = directionAtStart(points.toReversed())
  return { x: -x, y: -y }
}

// Where two sides meet once both have moved outwards.
const meet = (into: Side, out: Side, growth: Point, right: 1 | -1): Point => {
  const moveOf = ({ direction, share }: Side): Point => {
    const normal = { x: direction.y * right, y: -direction.x * right }
    const distance = blendByDirection(normal, growth.x, growth.y) * share
    return { x: normal.x * distance, y: normal.y * distance }
  }
  const [moveIn, moveOut] = [moveOf(into), moveOf(out)]
  const before = add(into.through, moveIn)
  const after = add(out.through, moveOut)
  const turn = cross(into.direction, out.direction)
  if (Math.abs(turn) < MIN_TURN) return mix(before, after, 0.5)
  const reach = cross(minus(after, before), out.direction) / turn
  const corner = add(before, {
    x: into.direction.x * reach,
    y: into.direction.y * reach,
  })
  const old = mix(into.through, out.through, 0.5)
  const length = Math.hypot(corner.x - old.x, corner.y - old.y)
  const longest =
    MAX_MITER *
      Math.max(
        Math.hypot(moveIn.x, moveIn.y),
        Math.hypot(moveOut.x, moveOut.y)
      ) +
    Math.hypot(into.through.x - old.x, into.through.y - old.y)
  return length > longest ? mix(old, corner, longest / length) : corner
}

// The new start of each segment. One too short for the move, as a stroke often
// has where it runs into another, shrinks to a point.
const placeJoints = (
  segments: Segment[],
  shares: EndShares[],
  growth: Point,
  right: 1 | -1
): Point[] => {
  const left = segments.map((_, index) => index)
  const joints: Point[] = []
  for (;;) {
    left.forEach((index, at) => {
      const last = left.at(at - 1)!
      const before = segments[last]!.controls
      const { controls } = segments[index]!
      const joint = meet(
        {
          through: before.at(-1)!,
          direction: directionAtEnd(before),
          share: shares[last]![1],
        },
        {
          through: controls[0]!,
          direction: directionAtStart(controls),
          share: shares[index]![0],
        },
        growth,
        right
      )
      // Also for those that are gone just before it.
      for (
        let gone = index;
        gone !== last;
        gone = (gone + segments.length - 1) % segments.length
      ) {
        joints[gone] = joint
      }
    })
    const turned = left.flatMap((index, at) => {
      const { controls } = segments[index]!
      const old = minus(controls.at(-1)!, controls[0]!)
      const now = minus(joints[left[(at + 1) % left.length]!]!, joints[index]!)
      return old.x * now.x + old.y * now.y < 0
        ? [{ at, length: Math.hypot(old.x, old.y) }]
        : []
    })
    if (turned.length === 0 || left.length <= 3) return joints
    const shortest = turned.reduce((best, one) =>
      one.length < best.length ? one : best
    )
    left.splice(shortest.at, 1)
  }
}

// Where the handles of a curve go when its ends move and its tangents stay.
const placeHandles = (controls: Point[], start: Point, end: Point): Point[] => {
  const [from, to] = [controls[0]!, controls.at(-1)!]
  const handles = controls.slice(1, -1)
  const chord = minus(to, from)
  const moved = minus(end, start)
  if (handles.length === 1) {
    const [into, out] = [directionAtStart(controls), directionAtEnd(controls)]
    const turn = cross(into, out)
    if (Math.abs(turn) < MIN_TURN) {
      const shift = mix(minus(start, from), minus(end, to), 0.5)
      return [add(handles[0]!, shift)]
    }
    const reach = cross(moved, out) / turn
    return [
      reach > 0
        ? add(start, { x: into.x * reach, y: into.y * reach })
        : mix(start, end, 0.5),
    ]
  }
  const length = Math.hypot(chord.x, chord.y)
  if (length === 0 || chord.x * moved.x + chord.y * moved.y <= 0) {
    return handles.map((_, at) => mix(start, end, (at + 1) / controls.length))
  }
  const scale = Math.hypot(moved.x, moved.y) / length
  return handles.map((handle, at) => {
    const [anchor, place] = at === 0 ? [from, start] : [to, end]
    const reach = minus(handle, anchor)
    return add(place, { x: reach.x * scale, y: reach.y * scale })
  })
}

// Moves both sides of all strokes, each by half of `growth`, so that strokes
// stay where they are. Gives the new place of each node.
export const moveSides = (
  { segments, points, edges }: Outline,
  shares: EndShares[],
  growth: Point
): Point[] => {
  const half = { x: growth.x / 2, y: growth.y / 2 }
  const { from, to, normal } = edges[0]!
  const right = cross(normal, minus(to, from)) > 0 ? 1 : -1
  const placed = points.map(({ x, y }) => ({ x, y }))
  const place = ({ nodes }: Anchor, { x, y }: Point) => {
    // A point halfway between two handles follows from them.
    if (nodes.length === 1) placed[nodes[0]!] = { x, y }
  }
  let first = 0
  while (first < segments.length) {
    const { path } = segments[first]!
    let end = first
    while (segments[end]?.path === path) end += 1
    const contour = segments.slice(first, end)
    const joints = placeJoints(contour, shares.slice(first, end), half, right)
    contour.forEach(({ controls }, index) => {
      const start = joints[index]!
      const stop = joints[(index + 1) % contour.length]!
      place(controls[0]!, start)
      placeHandles(controls, start, stop).forEach((handle, at) =>
        place(controls[at + 1]!, handle)
      )
    })
    first = end
  }
  return placed
}
