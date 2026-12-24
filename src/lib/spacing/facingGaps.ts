import type { Axis } from '@/lib/curves/bezier'
import type { InkBox } from '@/lib/curves/inkBox'
import { acrossOf, highOf, lowOf, type InkLine } from '@/lib/spacing/inkSlices'
import type { Contact } from '@/lib/spacing/strokeJoins'

// The white from one row up to the next one that it faces.
export interface Gap {
  low: number
  high: number
  size: number
  // How much the size differs from place to place, if that means anything.
  slope: number | null
  weight: number
  // Whether it counts as the white beside the lower and the higher row.
  counts: [boolean, boolean]
  // Whether the lower or the higher row is only dots beside a long stroke.
  dots: [boolean, boolean]
  // Whether the strokes on both sides of it touch each other elsewhere.
  touches: boolean
}

export interface Facing {
  low: number
  high: number
  sizes: Array<{ size: number; weight: number }>
  weight: number
  touches: boolean
}

const sumWeights = (parts: Array<{ weight: number }>) =>
  parts.reduce((sum, { weight }) => sum + weight, 0)

const TOUCH = 0.5
// A dot on a long stroke does not make a row for it, nor does a hook.
const MIN_SHARE = 0.3
// Two dots side by side do, as far apart as those of 音.
const MIN_REACH = 0.3
// Past the triangle at the end of a stroke, but near the tip of a dot.
const MIDDLE = 0.5
const TIP = 0.1
const SAME_LEVEL = 2
// Shorter than this beside another stroke, a short one is a dot, unless it is
// as flat as a bar.
const DOT_SHARE = 0.5
const FLAT = 1.4
const STEADY = 0.75

const rankSize = (sizes: Facing['sizes'], rank: number) => {
  const total = sumWeights(sizes)
  let passed = 0
  return (
    sizes.find(({ weight }) => {
      passed += weight
      return passed >= total * rank
    }) ?? sizes.at(-1)!
  ).size
}

interface Station {
  piece: number | null
  from: number
  to: number
  // The shapes that its two edges belong to.
  first: number
  last: number
}

// Where pieces cross, the white beside them can still be seen, up to whichever
// piece ends there.
export const readFacing = (
  lines: InkLine[],
  contacts: Map<string, Contact>,
  pieces: number[],
  seesCrossings = false
) => {
  const lengths = pieces.map(() => 0)
  const facing = new Map<string, Facing & { crosses: boolean }>()
  for (const { slices, weight } of lines) {
    const stations: Station[] = []
    for (const { shape, from, to } of slices) {
      const piece = pieces[shape]!
      const last = stations.at(-1)
      if (last && from <= last.to + TOUCH) {
        if (to > last.to) {
          last.to = to
          last.last = shape
        }
        if (last.piece !== piece) last.piece = null
      } else {
        stations.push({ piece, from, to, first: shape, last: shape })
      }
    }
    const pieceAt = ({ piece }: Station, end: number) =>
      seesCrossings ? pieces[end]! : piece
    const seen = stations.flatMap((station) => [
      pieceAt(station, station.first),
      pieceAt(station, station.last),
    ])
    for (const piece of new Set(seen)) {
      if (piece !== null) lengths[piece]! += weight
    }
    stations.slice(1).forEach((station, index) => {
      const before = stations[index]!
      const { from, first } = station
      const { to, last } = before
      const [low, high] = [pieceAt(before, last), pieceAt(station, first)]
      if (low === null || high === null || low === high) return
      const pair = [first, last].sort((left, right) => left - right).join(':')
      const key = `${low}:${high}:${pair}`
      const found = facing.get(key) ?? {
        low,
        high,
        sizes: [],
        weight: 0,
        crosses: contacts.get(pair)?.crosses ?? false,
        touches: contacts.has(pair),
      }
      found.sizes.push({ size: from - to, weight })
      found.weight += weight
      facing.set(key, found)
    })
  }
  return {
    lengths,
    // A slanted post is not above or below what it passes through, but a bent
    // one can be.
    facing: [...facing.values()].filter(
      ({ low, high, crosses, sizes, weight }) => {
        const all = sizes.map(({ size }) => size)
        return (
          !crosses ||
          (weight > MIN_SHARE * Math.min(lengths[low]!, lengths[high]!) &&
            Math.min(...all) > STEADY * Math.max(...all))
        )
      }
    ),
  }
}

export const isLevel = (
  one: InkBox,
  other: InkBox,
  axis: Axis,
  within = SAME_LEVEL
) =>
  Math.abs(lowOf(one, axis) - lowOf(other, axis)) <= within &&
  Math.abs(highOf(one, axis) - highOf(other, axis)) <= within

// Strokes side by side at one height, like the dots of 平, are one row.
const findRowNumbers = (
  boxes: InkBox[],
  stays: boolean[],
  facing: Facing[],
  axis: Axis
) => {
  const rows = boxes.map((_, piece) => piece)
  const haveSameNeighbour = (one: number, other: number) => {
    const listNeighbours = (row: number) =>
      facing.flatMap(({ low, high }) =>
        rows[low] === row
          ? [`above:${rows[high]}`]
          : rows[high] === row
            ? [`below:${rows[low]}`]
            : []
      )
    const neighbours = new Set(listNeighbours(one))
    return listNeighbours(other).some((key) => neighbours.has(key))
  }
  let isDone = false
  while (!isDone) {
    isDone = true
    boxes.forEach((box, piece) =>
      boxes.slice(0, piece).forEach((other, index) => {
        const [row, otherRow] = [rows[piece]!, rows[index]!]
        if (
          row === otherRow ||
          stays[piece] ||
          stays[index] ||
          !isLevel(box, other, axis) ||
          !haveSameNeighbour(row, otherRow)
        ) {
          return
        }
        rows.forEach((value, at) => {
          if (value === row) rows[at] = otherRow
        })
        isDone = false
      })
    )
  }
  return rows
}

// Which pieces make a row, by the number of one of them, and the white between
// rows.
export const readRows = (
  { lengths, facing }: ReturnType<typeof readFacing>,
  width: number,
  boxes: InkBox[],
  stays: boolean[],
  axis: Axis
) => {
  const rows = findRowNumbers(boxes, stays, facing, axis)
  const across = acrossOf(axis)
  const listParts = (row: number) =>
    boxes.flatMap((_, piece) => (rows[piece] === row ? [piece] : []))
  const reachOf = (parts: number[]) =>
    Math.max(...parts.map((piece) => highOf(boxes[piece]!, across))) -
    Math.min(...parts.map((piece) => lowOf(boxes[piece]!, across)))
  const lengthOf = (row: number) =>
    listParts(row).reduce((sum, piece) => sum + lengths[piece]!, 0)

  const isShort = (row: number) =>
    listParts(row).every((piece) => lengths[piece]! < MIN_SHARE * width)

  const isDotBeside = (row: number, beside: number) =>
    isShort(row) &&
    listParts(row).every(
      (piece) =>
        lengths[piece]! < DOT_SHARE * lengthOf(beside) &&
        reachOf([piece]) <
          FLAT * (highOf(boxes[piece]!, axis) - lowOf(boxes[piece]!, axis))
    )

  const found = new Map<string, Facing[]>()
  for (const pair of facing) {
    const [low, high] = [rows[pair.low]!, rows[pair.high]!]
    if (low === high) continue
    const key = `${low}:${high}`
    found.set(key, [...(found.get(key) ?? []), pair])
  }
  const lows = new Set([...found.values()].map(([pair]) => rows[pair!.low]))
  const highs = new Set([...found.values()].map(([pair]) => rows[pair!.high]))
  // By each part of the other row alone, or dots would add up when bold.
  const shareOf = (pairs: Facing[], row: number, other: 'low' | 'high') =>
    Math.max(
      ...pairs.map((pair) =>
        sumWeights(pairs.filter((next) => next[other] === pair[other]))
      )
    ) / lengthOf(row)
  const isDot = (row: number) => isShort(row) && lows.has(row) && highs.has(row)
  const isDotted = (row: number, beside: number, side: 'low' | 'high') => {
    if (!isDot(row)) return false
    const dots = new Set(
      facing.flatMap((pair) =>
        rows[pair[side === 'low' ? 'high' : 'low']] === beside &&
        isDot(rows[pair[side]]!)
          ? [pair[side]]
          : []
      )
    )
    return (
      dots.size > 1 &&
      reachOf([...dots]) >= MIN_REACH * reachOf(listParts(beside))
    )
  }

  const gaps = [...found.values()].map((pairs): Gap => {
    const [low, high] = [rows[pairs[0]!.low]!, rows[pairs[0]!.high]!]
    const isSeen = [
      shareOf(pairs, low, 'high') >= MIN_SHARE,
      shareOf(pairs, high, 'low') >= MIN_SHARE,
    ] as const
    const sizes = pairs
      .flatMap((pair) => pair.sizes)
      .sort((left, right) => left.size - right.size)
    const isAtTip = isShort(low) || isShort(high)
    return {
      low,
      high,
      size: rankSize(sizes, isAtTip ? TIP : MIDDLE),
      slope: isAtTip ? null : rankSize(sizes, 0.75) - rankSize(sizes, 0.25),
      weight: sumWeights(pairs),
      counts: [
        isSeen[0] || isDotted(high, low, 'high'),
        isSeen[1] || isDotted(low, high, 'low'),
      ],
      dots: [isDotBeside(low, high), isDotBeside(high, low)],
      touches: pairs.every(({ touches }) => touches),
    }
  })
  return { rows, gaps }
}

// Dots that no single line meets, one after another.
export const readBoxRows = (boxes: InkBox[], axis: Axis): Gap[] => {
  const order = boxes
    .map((box, piece) => ({
      piece,
      from: lowOf(box, axis),
      to: highOf(box, axis),
    }))
    .sort((left, right) => left.from - right.from)
  const gaps = order.slice(1).map(
    ({ piece, from }, index): Gap => ({
      low: order[index]!.piece,
      high: piece,
      size: from - order[index]!.to,
      slope: 0,
      weight: 1,
      counts: [true, true],
      dots: [false, false],
      touches: false,
    })
  )
  return gaps.every(({ size }) => size > 0) ? gaps : []
}
