import type { PathData } from '@/domain'
import type { Axis, Point } from '@/lib/curves/bezier'
import {
  acrossOf,
  highOf,
  lowOf,
  median,
  readShape,
  sliceShape,
  type InkSlice,
} from '@/lib/spacing/inkSlices'

// White between two strokes, drawn along the axis.
export interface GapMark {
  axis: Axis
  from: number
  to: number
  across: number
  size: number
}

type Gap = 'below' | 'above' | 'beyondBelow' | 'beyondAbove'

interface Line {
  at: number
  key: string
  gaps: Partial<Record<Gap, { from: number; to: number }>>
}

const SAMPLES = 24
const PAIRS: Array<{ gaps: [Gap, Gap]; slack: number }> = [
  // An odd number of units cannot be halved.
  { gaps: ['below', 'above'], slack: 1.001 },
  { gaps: ['beyondBelow', 'below'], slack: 0.501 },
  { gaps: ['above', 'beyondAbove'], slack: 0.501 },
]

export interface GapFinder {
  // How much further along the axis two gaps are equal.
  listSnaps(axis: Axis, shift: Point): number[]
  // Marked away from the pointer, which can be a finger.
  listMarks(axis: Axis, shift: Point, pointer: Point): GapMark[]
}

const findGaps = (own: { from: number; to: number }, ink: InkSlice[]) => {
  const next = ink.findIndex(({ from }) => from > own.from)
  const count = next < 0 ? ink.length : next
  const [beyondBelow, below] = [ink[count - 2], ink[count - 1]]
  const [above, beyondAbove] = [ink[count], ink[count + 1]]
  // Nothing is between strokes that touch.
  if ((below && below.to >= own.from) || (above && above.from <= own.to)) {
    return null
  }
  const between = (
    low: { to: number } | undefined,
    high: { from: number } | undefined
  ) => (low && high ? { from: low.to, to: high.from } : undefined)
  return {
    key: [
      beyondBelow?.last,
      below?.last,
      above?.first,
      beyondAbove?.first,
    ].join(),
    gaps: {
      beyondBelow: between(beyondBelow, below),
      below: between(below, own),
      above: between(own, above),
      beyondAbove: between(above, beyondAbove),
    },
  }
}

export const makeGapFinder = (
  moving: PathData[],
  others: PathData[]
): GapFinder => {
  const shape = readShape(moving)
  const rest = readShape(others)

  // The lines across the moving strokes that most agree on their neighbours.
  const readRow = (axis: Axis, shift: Point): Line[] => {
    const across = acrossOf(axis)
    const start = lowOf(shape.box, across)
    const size = highOf(shape.box, across) - start
    const rows = new Map<string, Line[]>()
    for (let step = 0; step < SAMPLES; step += 1) {
      const place = start + ((step + 0.5) / SAMPLES) * size
      const slices = sliceShape(shape, axis, place)
      if (slices.length === 0) continue
      const at = place + shift[across]
      const own = {
        from: slices[0]!.from + shift[axis],
        to: Math.max(...slices.map(({ to }) => to)) + shift[axis],
      }
      const found = findGaps(own, sliceShape(rest, axis, at))
      if (!found) continue
      const row = rows.get(found.key)
      if (row) row.push({ at, ...found })
      else rows.set(found.key, [{ at, ...found }])
    }
    return [...rows.values()].reduce<Line[]>(
      (best, row) => (row.length > best.length ? row : best),
      []
    )
  }

  const measure = (row: Line[], gap: Gap) =>
    row[0]?.gaps[gap]
      ? median(row.map(({ gaps }) => gaps[gap]!.to - gaps[gap]!.from))
      : null

  // Positive where the first gap is the smaller one.
  const listPairs = (row: Line[]) =>
    PAIRS.flatMap(({ gaps, slack }) => {
      const [first, second] = gaps.map((gap) => measure(row, gap))
      return first == null || second == null
        ? []
        : [{ gaps, slack, difference: second - first }]
    })

  return {
    listSnaps: (axis, shift) =>
      listPairs(readRow(axis, shift)).map(({ gaps, difference }) => {
        if (gaps[0] === 'below') return difference / 2
        // Moving on widens the gap below and narrows the one above.
        return -difference
      }),
    listMarks: (axis, shift, pointer) => {
      const row = readRow(axis, shift)
      const equal = new Set(
        listPairs(row).flatMap(({ gaps, slack, difference }) =>
          Math.abs(difference) <= slack ? gaps : []
        )
      )
      const ends = [
        row[row.length >> 3],
        row[row.length - 1 - (row.length >> 3)],
      ]
      const pointerAt = pointer[acrossOf(axis)]
      const line = ends.reduce((best, end) =>
        end &&
        best &&
        Math.abs(end.at - pointerAt) > Math.abs(best.at - pointerAt)
          ? end
          : best
      )
      return line
        ? [...equal].map((gap) => ({
            axis,
            ...line.gaps[gap]!,
            across: line.at,
            size: Math.round(measure(row, gap)!),
          }))
        : []
    },
  }
}
