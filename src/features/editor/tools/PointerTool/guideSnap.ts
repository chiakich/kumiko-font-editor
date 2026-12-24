import {
  getDistanceToGuideline,
  getGuidelineVectors,
  type GuidelinePlace,
} from '@/domain'

export interface SnapLine {
  x1: number
  y1: number
  x2: number
  y2: number
}

// What dragged points already line up with on one axis.
export interface AxisSnap {
  diff: number
  line?: SnapLine
}

// Moving by `distance` along the unit vector `across` reaches the line.
interface Constraint {
  across: { x: number; y: number }
  distance: number
  isGuide: boolean
  line?: SnapLine
}

const LINE_REACH = 20000
const PARALLEL = 1e-6
// A node in whole units is at most this far from an angled guide it is on.
const ON_GUIDE = Math.SQRT1_2

const toConstraint = (
  point: { x: number; y: number },
  guide: GuidelinePlace
): Constraint => {
  const { along, across } = getGuidelineVectors(guide.angle)
  return {
    across,
    distance: -getDistanceToGuideline(point, guide),
    isGuide: true,
    line: {
      x1: guide.x - along.x * LINE_REACH,
      y1: guide.y - along.y * LINE_REACH,
      x2: guide.x + along.x * LINE_REACH,
      y2: guide.y + along.y * LINE_REACH,
    },
  }
}

// A small offset from a guide, like an overshoot, is drawn on purpose.
const isApproached = (
  { across, distance }: Constraint,
  delta: { x: number; y: number }
) => {
  const atStart = Math.abs(distance + delta.x * across.x + delta.y * across.y)
  return atStart <= ON_GUIDE || Math.abs(distance) < atStart / 2
}

// The move that meets both, or null when their lines never cross.
const meetBoth = (first: Constraint, second: Constraint) => {
  const { across: a, distance: p } = first
  const { across: b, distance: q } = second
  const determinant = a.x * b.y - a.y * b.x
  if (Math.abs(determinant) < PARALLEL) return null
  return {
    x: (p * b.y - q * a.y) / determinant,
    y: (q * a.x - p * b.x) / determinant,
  }
}

// Moves dragged points onto the nearest guide, and along it onto a second one
// or onto what they line up with. Null when no guide is near enough.
export const snapToGuides = ({
  points,
  guides,
  tolerance,
  delta,
  lockedAxis,
  aligned = {},
}: {
  points: Array<{ x: number; y: number }>
  guides: GuidelinePlace[]
  tolerance: number
  // How far the points have been dragged.
  delta?: { x: number; y: number }
  lockedAxis?: 'x' | 'y'
  aligned?: { x?: AxisSnap | null; y?: AxisSnap | null }
}): {
  x: number
  y: number
  isExact: { x: boolean; y: boolean }
  lines: SnapLine[]
} | null => {
  const axes = { x: { x: 1, y: 0 }, y: { x: 0, y: 1 } }
  const candidates: Constraint[] = [
    ...guides
      .flatMap((guide) => points.map((point) => toConstraint(point, guide)))
      .filter((guide) => !delta || isApproached(guide, delta)),
    ...(['x', 'y'] as const).flatMap((axis) => {
      const snap = aligned[axis]
      return snap && axis !== lockedAxis
        ? [
            {
              across: axes[axis],
              distance: snap.diff,
              isGuide: false,
              line: snap.line,
            },
          ]
        : []
    }),
  ]
    .filter(({ distance }) => Math.abs(distance) <= tolerance)
    .sort((left, right) => Math.abs(left.distance) - Math.abs(right.distance))

  const locked: Constraint | undefined = lockedAxis && {
    across: axes[lockedAxis],
    distance: 0,
    isGuide: false,
  }
  for (const first of candidates) {
    let move = {
      x: first.across.x * first.distance,
      y: first.across.y * first.distance,
    }
    const met = [first]
    const others = locked ? [locked] : candidates
    for (const second of others) {
      const both = second === first ? null : meetBoth(first, second)
      if (both && Math.hypot(both.x, both.y) <= tolerance * 2) {
        move = both
        met.push(second)
        break
      }
    }
    if (locked && met.length < 2) continue
    // Without a guide the plain alignment says the same.
    if (!met.some(({ isGuide }) => isGuide)) return null
    // Only an angled guide ends between whole units.
    const settle = (axis: 'x' | 'y') => {
      const straight = met.find(({ across }) => Math.abs(across[axis]) === 1)
      return straight
        ? { move: straight.across[axis] * straight.distance, isExact: true }
        : { move: move[axis], isExact: false }
    }
    const [x, y] = [settle('x'), settle('y')]
    return {
      x: x.move,
      y: y.move,
      isExact: { x: x.isExact, y: y.isExact },
      lines: met.flatMap(({ line }) => (line ? [line] : [])),
    }
  }
  return null
}
