import { type Outline, windingAt } from '@/lib/components/partScaling/outline'

interface Side {
  // Where the side stands, and what it covers along the other axis.
  at: number
  low: number
  high: number
  isForward: boolean
  column: number
}

// Drawn or interpolated lines are often a unit or two off, for each stem width.
const MAX_OFFSET = 1 / 25
const MIN_LOOSE_LENGTH = 1 / 2

// The nodes of an upright or level line move as one, also where another stroke
// crosses it. Holds the leading column for the x of node 0, its y, and so on.
export const findSharedColumns = (
  { nodeCount, segments, edges }: Outline,
  stemSize: number
): Int32Array => {
  const leaders = Int32Array.from({ length: nodeCount * 2 }, (_, at) => at)
  const leaderOf = (column: number) => {
    let leader = column
    while (leaders[leader] !== leader) {
      leader = leaders[leader]!
    }
    return leader
  }
  const join = (left: number, right: number) => {
    const [first, second] = [leaderOf(left), leaderOf(right)]
    leaders[Math.max(first, second)] = Math.min(first, second)
  }
  const maxOffset = stemSize * MAX_OFFSET

  // Imported outlines often end on a second node at the place of the first.
  let first = 0
  segments.forEach(({ path, controls }, index) => {
    const isLast = segments[index + 1]?.path !== path
    const [end, start] = [
      controls.at(-1)!,
      segments[isLast ? first : index + 1]!.controls[0]!,
    ]
    if (isLast) first = index + 1
    if (end.nodes.length > 1 || start.nodes.length > 1) return
    join(end.nodes[0]! * 2, start.nodes[0]! * 2)
    join(end.nodes[0]! * 2 + 1, start.nodes[0]! * 2 + 1)
  })

  for (const [offset, axis, along] of [
    [0, 'x', 'y'],
    [1, 'y', 'x'],
  ] as const) {
    const sides: Side[] = []
    for (const { controls, length } of segments) {
      const [from, to] = controls
      const tilt = Math.abs(from![axis] - to![axis])
      const isLevel =
        tilt === 0 ||
        (tilt <= maxOffset && length >= stemSize * MIN_LOOSE_LENGTH)
      if (controls.length > 2 || !isLevel) {
        continue
      }
      const column = from!.nodes[0]! * 2 + offset
      join(column, to!.nodes[0]! * 2 + offset)
      sides.push({
        at: (from![axis] + to![axis]) / 2,
        low: Math.min(from![along], to![along]),
        high: Math.max(from![along], to![along]),
        isForward: to![along] > from![along],
        column,
      })
    }
    sides.sort((left, right) => left.low - right.low)
    sides.forEach((side, index) => {
      let before: Side | undefined
      for (const other of sides.slice(0, index)) {
        if (
          other.isForward === side.isForward &&
          Math.abs(other.at - side.at) <= maxOffset &&
          (!before || other.high >= before.high)
        ) {
          before = other
        }
      }
      if (!before) {
        return
      }
      const middle = (before.high + side.low) / 2
      const isOneLine =
        before.high >= side.low ||
        windingAt(
          edges,
          axis === 'x' ? { x: side.at, y: middle } : { x: middle, y: side.at }
        ) !== 0
      if (isOneLine) {
        join(before.column, side.column)
      }
    })
  }
  return leaders.map((_, column) => leaderOf(column))
}
