import type { PathData } from '@/domain'
import type { Axis } from '@/lib/curves/bezier'
import type { InkBox } from '@/lib/curves/inkBox'
import {
  isLevel,
  readBoxRows,
  readFacing,
  readRows,
  type Gap,
} from '@/lib/spacing/facingGaps'
import {
  highOf,
  lowOf,
  readShape,
  sliceLines,
  type Shape,
} from '@/lib/spacing/inkSlices'
import { findContacts, joinShapes } from '@/lib/spacing/strokeJoins'

// few: nothing lies between two others. joined: nothing can move by itself.
// crowded: no white is left to share. unordered: the rows cannot be told.
export type SpacingBlocker = 'few' | 'joined' | 'crowded' | 'unordered'

export type EvenSpacing =
  // Even when every gap is the same, also between strokes that stay.
  | { shifts: number[]; isEven: boolean; blocker: null }
  | { shifts: null; blocker: SpacingBlocker }

interface Neighbours {
  below: Gap[]
  above: Gap[]
}

const HALF_UNIT = 0.501
const EVEN = 2
const MAX_SPREAD = 0.25
const MAX_SLOPE = 0.5
const FLAT_SHARE = 0.1
const PAST_SHARE = 0.05
// Two dots that lean apart reach a little differently far.
const NEAR_LEVEL = 5

const isAround = (outer: InkBox, inner: InkBox) =>
  (['x', 'y'] as const).every(
    (axis) =>
      lowOf(outer, axis) <= lowOf(inner, axis) + 1 &&
      highOf(outer, axis) >= highOf(inner, axis) - 1
  )

const makeOrder = (gaps: Gap[]) => {
  const next = new Map<number, number[]>()
  for (const { low, high } of gaps) {
    next.set(low, [...(next.get(low) ?? []), high])
  }
  // A piece like 工 comes both before and after what is inside it.
  return (low: number, high: number, without: number) => {
    const reached = new Set([low])
    for (const row of reached) {
      if (row === without) continue
      for (const other of next.get(row) ?? []) reached.add(other)
    }
    return low !== high && reached.has(high)
  }
}

// Without the gaps that lead past something else.
const listDirect = (gaps: Gap[], isInOrder: ReturnType<typeof makeOrder>) =>
  gaps.filter(
    ({ low, high }) =>
      !gaps.some(
        (other) =>
          (other.low === low && isInOrder(other.high, high, low)) ||
          (other.high === high && isInOrder(low, other.low, high))
      )
  )

const countsAtAll = ({ counts }: Gap) => counts[0] || counts[1]

// Rows between two others, with the gaps that are to be the same.
const findMovable = (
  gaps: Gap[],
  stays: boolean[],
  countsFor: (gap: Gap, side: 0 | 1) => boolean
) => {
  const isInOrder = makeOrder(gaps.filter(countsAtAll))
  const movable = new Map<number, Neighbours>()
  for (const row of new Set(gaps.map(({ low }) => low))) {
    if (stays[row]) continue
    const below = listDirect(
      gaps.filter((gap) => gap.high === row && countsFor(gap, 1)),
      isInOrder
    )
    const above = listDirect(
      gaps.filter((gap) => gap.low === row && countsFor(gap, 0)),
      isInOrder
    )
    // Dots go between long strokes, and never push them.
    const isBesideDots =
      below.some(({ dots }) => dots[0]) || above.some(({ dots }) => dots[1])
    if (below.length > 0 && above.length > 0 && !isBesideDots)
      movable.set(row, { below, above })
  }
  return movable
}

// Puts every row halfway between its neighbours, all at the same time.
const solve = (movable: Map<number, Neighbours>): Map<number, number> => {
  const rows = [...movable.keys()]
  const table = rows.map((row, index) => {
    const line = [...rows.map(() => 0), 0]
    const add = (gaps: Gap[], sign: 1 | -1) => {
      const total = gaps.reduce((sum, { weight }) => sum + weight, 0)
      for (const { low, high, size, weight } of gaps) {
        const other = rows.indexOf(sign === 1 ? high : low)
        const share = weight / total
        line[index]! += share
        if (other >= 0) line[other]! -= share
        line[rows.length]! += sign * share * size
      }
    }
    add(movable.get(row)!.above, 1)
    add(movable.get(row)!.below, -1)
    return line
  })
  table.forEach((line, index) => {
    const lead = line[index]!
    line.forEach((value, column) => (line[column] = value / lead))
    table.forEach((other, at) => {
      const factor = other[index]!
      if (at === index || factor === 0) return
      other.forEach(
        (value, column) => (other[column] = value - factor * line[column]!)
      )
    })
  })
  return new Map(rows.map((row, index) => [row, table[index]![rows.length]!]))
}

const spread = (values: number[]) =>
  values.length > 1 ? Math.max(...values) - Math.min(...values) : 0

const moveShape = (shape: Shape, axis: Axis, by: number): Shape => {
  const moveBox = (box: InkBox): InkBox =>
    axis === 'x'
      ? { ...box, xMin: box.xMin + by, xMax: box.xMax + by }
      : { ...box, yMin: box.yMin + by, yMax: box.yMax + by }
  return {
    box: moveBox(shape.box),
    outlines: shape.outlines.map(({ points, closed, box }) => ({
      closed,
      box: moveBox(box),
      points: points.map((point) => ({ ...point, [axis]: point[axis] + by })),
    })),
  }
}

const joinBoxes = (boxes: InkBox[]): InkBox => ({
  xMin: Math.min(...boxes.map(({ xMin }) => xMin)),
  xMax: Math.max(...boxes.map(({ xMax }) => xMax)),
  yMin: Math.min(...boxes.map(({ yMin }) => yMin)),
  yMax: Math.max(...boxes.map(({ yMax }) => yMax)),
})

// Strokes at one height stay so, though each asks for a little more or less.
const roundShifts = (exact: number[], boxes: InkBox[], axis: Axis) => {
  const levels: number[][] = []
  exact.forEach((shift, piece) => {
    const level = levels.find(
      ([other]) =>
        isLevel(boxes[other!]!, boxes[piece]!, axis, NEAR_LEVEL) &&
        Math.abs(exact[other!]! - shift) <= EVEN
    )
    if (level) level.push(piece)
    else levels.push([piece])
  })
  const shifts = exact.map(() => 0)
  for (const level of levels) {
    // One that has to stay keeps the others.
    const shift = level.some((piece) => exact[piece] === 0)
      ? 0
      : level.reduce((sum, piece) => sum + exact[piece]!, 0) / level.length
    // Half a unit is as near as whole units get.
    if (Math.abs(shift) <= HALF_UNIT) continue
    for (const piece of level) shifts[piece] = Math.round(shift)
  }
  return shifts
}

// How far each group of contours has to move along the axis so that the white
// between them is the same.
export const spaceEvenly = (groups: PathData[][], axis: Axis): EvenSpacing => {
  const blocked = (blocker: SpacingBlocker): EvenSpacing => ({
    shifts: null,
    blocker,
  })
  if (groups.length < 2) return blocked('few')
  const shapes = groups.map(readShape)
  const lines = sliceLines(shapes, axis)
  const contacts = findContacts(shapes, axis, lines)
  const pieces = joinShapes(shapes.length, contacts)
  const boxes = Array.from({ length: Math.max(...pieces) + 1 }, (_, piece) =>
    joinBoxes(
      shapes.flatMap(({ box }, index) => (pieces[index] === piece ? [box] : []))
    )
  )
  // A frame, or a post that others can slide on.
  const posts = new Set(
    [...contacts.values()].flatMap(({ post }) =>
      post === null ? [] : [pieces[post]]
    )
  )
  const whole = joinBoxes(boxes)
  const height = highOf(whole, axis) - lowOf(whole, axis)
  const seen = readFacing(lines, contacts, pieces)
  const isFree = (piece: number) =>
    !posts.has(piece) &&
    !boxes.some(
      (inner, other) => other !== piece && isAround(boxes[piece]!, inner)
    )
  const areTouching = (one: number, other: number) =>
    [...contacts.values()].some(({ shapes }) => {
      const pair = shapes.map((shape) => pieces[shape])
      return pair.includes(one) && pair.includes(other)
    })
  // Joined strokes that reach in between others, like the upright of 示.
  const isHooked = (piece: number) =>
    pieces.filter((other) => other === piece).length > 1 &&
    seen.facing.some(({ low, high }) => {
      if (low !== piece && high !== piece) return false
      const other = low === piece ? high : low
      return (
        !isAround(boxes[other]!, boxes[piece]!) &&
        !areTouching(low, high) &&
        highOf(boxes[low]!, axis) - lowOf(boxes[high]!, axis) >
          PAST_SHARE * height
      )
    })
  const stays = boxes.map(
    (box, piece) =>
      !isFree(piece) ||
      lowOf(box, axis) <= lowOf(whole, axis) ||
      highOf(box, axis) >= highOf(whole, axis) ||
      isHooked(piece)
  )

  const width = lines.reduce((sum, { weight }) => sum + weight, 0)
  const read = readRows(seen, width, boxes, stays, axis)
  const { rows } = read
  let { gaps } = read
  let movable = findMovable(gaps, stays, ({ counts }, side) => counts[side])
  if (movable.size === 0) movable = findMovable(gaps, stays, countsAtAll)
  if (movable.size === 0 && !gaps.some(countsAtAll)) {
    gaps = readBoxRows(boxes, axis)
    movable = findMovable(gaps, stays, countsAtAll)
  }
  if (movable.size === 0) {
    if (groups.length < 3) return blocked('few')
    return blocked(boxes.length < groups.length ? 'joined' : 'unordered')
  }

  const exact = solve(movable)
  const sizeAfter = ({ low, high, size }: Gap) =>
    size + (exact.get(high) ?? 0) - (exact.get(low) ?? 0)
  let narrowest = Infinity
  for (const { below, above } of movable.values()) {
    const beside = [...below, ...above]
    const sizes = beside.map(sizeAfter)
    if (!sizes.every(Number.isFinite)) return blocked('unordered')
    if (Math.min(...sizes) < 1) return blocked('crowded')
    const middle = sizes.reduce((sum, size) => sum + size, 0) / sizes.length
    if (
      spread(sizes) > Math.max(EVEN, MAX_SPREAD * middle) ||
      // Like the third dot of 氵, that rises where the others fall.
      spread(beside.flatMap(({ slope }) => slope ?? [])) >
        Math.max(FLAT_SHARE * height, MAX_SLOPE * middle)
    ) {
      return blocked('unordered')
    }
    narrowest = Math.min(narrowest, ...sizes)
  }
  // Something that is in no row, like a dot, can be in the way.
  if (gaps.some((gap) => sizeAfter(gap) < Math.min(gap.size, narrowest) / 2)) {
    return blocked('crowded')
  }

  const rounded = roundShifts(
    boxes.map(
      (_, piece) => exact.get(gaps === read.gaps ? rows[piece]! : piece) ?? 0
    ),
    boxes,
    axis
  )
  // A long slanted stroke would come out past those that stay.
  const leaves = boxes.some(
    (box, piece) =>
      lowOf(box, axis) + rounded[piece]! < lowOf(whole, axis) - 1 ||
      highOf(box, axis) + rounded[piece]! > highOf(whole, axis) + 1
  )
  if (leaves) return blocked('unordered')
  const shifts = pieces.map((piece) => rounded[piece]!)
  if (shifts.some((shift) => shift !== 0)) {
    const after = findContacts(
      shapes.map((shape, index) => moveShape(shape, axis, shifts[index]!)),
      axis
    )
    const isSame =
      after.size === contacts.size &&
      [...contacts].every(([key, { post }]) => after.get(key)?.post === post)
    if (!isSame) return blocked('unordered')
  }
  // Also the white above an upright, like that under the dot of 主.
  const all =
    gaps === read.gaps
      ? [
          ...gaps,
          ...readRows(
            readFacing(lines, contacts, pieces, true),
            width,
            boxes,
            stays,
            axis
          ).gaps,
        ]
      : gaps
  const counted = all.filter(
    (gap) =>
      countsAtAll(gap) &&
      // Such as the end of a Ming bar beside the upright that it carries.
      !(gap.touches && !movable.has(gap.low) && !movable.has(gap.high))
  )
  const sizes = listDirect(counted, makeOrder(counted)).map(({ size }) => size)
  return { shifts, isEven: spread(sizes) <= EVEN, blocker: null }
}
