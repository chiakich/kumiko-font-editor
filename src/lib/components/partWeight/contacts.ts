import {
  type Edge,
  type Point,
  windingAt,
} from '@/lib/components/partScaling/outline'
import { blendByDirection } from '@/lib/components/partScaling/stems'
import {
  dot,
  lengthOf,
  minus,
  turnTo,
} from '@/lib/components/partWeight/vectors'

type Lines = Array<{ from: Point; to: Point }>

interface Row {
  // Where the outline is met, from left to right.
  hits: Array<{ x: number; turn: number }>
}

// Where each whole unit of height meets the outline. Ink turns by one.
const readRows = (lines: Lines): Row[] => {
  const doubleArea = lines.reduce(
    (sum, { from, to }) => sum + from.x * to.y - to.x * from.y,
    0
  )
  const lowest = Math.floor(
    lines.reduce((low, { to }) => Math.min(low, to.y), Infinity)
  )
  const rows: Row[] = []
  for (const { from, to } of lines) {
    const [low, high] = from.y < to.y ? [from, to] : [to, from]
    const turn = (to.y > from.y ? -1 : 1) * Math.sign(doubleArea)
    const slope = (high.x - low.x) / (high.y - low.y)
    for (let at = Math.ceil(low.y); at < high.y; at += 1) {
      const row = (rows[at - lowest] ??= { hits: [] })
      row.hits.push({ x: low.x + (at - low.y) * slope, turn })
    }
  }
  rows.forEach(({ hits }) => hits.sort((left, right) => left.x - right.x))
  // Free rows below and above join the paper on both sides.
  return [
    { hits: [] },
    ...Array.from(rows, (row) => row ?? { hits: [] }),
    { hits: [] },
  ]
}

// The area where the outline runs the wrong way round, as a counter does that
// comes out of its stroke.
const measureTurned = (rows: Row[]) => {
  let area = 0
  for (const { hits } of rows) {
    let winding = 0
    hits.forEach(({ x, turn }, index) => {
      winding += turn
      const next = hits[index + 1]
      if (winding < 0 && next) area += next.x - x
    })
  }
  return area
}

interface Run {
  from: number
  to: number
}

// Outlines that only touch leave less than this between them.
const TOUCHING = 0.3

const listInk = ({ hits }: Row) => {
  const ink: Run[] = []
  let winding = 0
  let from = 0
  for (const { x, turn } of hits) {
    if (winding === 0) from = x
    winding += turn
    if (winding !== 0) continue
    const last = ink.at(-1)
    if (last && from - last.to < TOUCHING) last.to = x
    else if (x - from > TOUCHING) ink.push({ from, to: x })
  }
  return ink
}

const listPaper = (ink: Run[]): Run[] =>
  [...ink, null].map((run, index) => ({
    from: ink[index - 1]?.to ?? -Infinity,
    to: run?.from ?? Infinity,
  }))

// Without the gaps of less than two units, which nobody can see.
const closeGaps = (rows: Run[][]): Run[][] =>
  [...rows, []].map((row, index) => {
    const joined: Run[] = []
    const both = [...row, ...(rows[index - 1] ?? [])]
    for (const { from, to } of both.sort((one, two) => one.from - two.from)) {
      const last = joined.at(-1)
      if (last && from - 1 <= last.to) last.to = Math.max(last.to, to + 1)
      else joined.push({ from: from - 1, to: to + 1 })
    }
    return joined
  })

// How many pieces the runs of all rows make up that are not just crumbs.
const countPieces = (rows: Run[][], minArea: number) => {
  const leaders: number[] = []
  const areas: number[] = []
  const leaderOf = (piece: number) => {
    let leader = piece
    while (leaders[leader] !== leader) leader = leaders[leader]!
    leaders[piece] = leader
    return leader
  }
  let before: Array<Run & { piece: number }> = []
  for (const row of rows) {
    const now = row.map((run) => {
      const piece = leaders.push(leaders.length) - 1
      areas.push(run.to - run.from)
      return { ...run, piece }
    })
    let first = 0
    for (const run of now) {
      while (first < before.length && before[first]!.to <= run.from) first += 1
      for (
        let at = first;
        at < before.length && before[at]!.from < run.to;
        at += 1
      ) {
        const [one, other] = [leaderOf(run.piece), leaderOf(before[at]!.piece)]
        if (one === other) continue
        leaders[one] = other
        areas[other]! += areas[one]!
      }
    }
    before = now
  }
  return leaders.filter(
    (leader, piece) => leader === piece && areas[piece]! > minArea
  ).length
}

// A smaller piece does not show, next to the square of a stroke's width.
const CRUMB = 0.005

const readInk = (lines: Lines, stemSize: number) => {
  const rows = readRows(lines)
  const ink = rows.map(listInk)
  const minArea = CRUMB * stemSize * stemSize
  const count = (runs: Run[][]) => ({
    pieces: countPieces(runs, minArea),
    counters: countPieces(runs.map(listPaper), minArea),
  })
  return {
    turned: measureTurned(rows),
    area: ink.flat().reduce((sum, { from, to }) => sum + to - from, 0),
    drawn: count(ink),
    seen: count(closeGaps(ink)),
  }
}

interface Neck {
  // The edges that start at both sides of it.
  ends: readonly [number, number]
  size: number
  along: Point
}

// Turns between these are corners where one stroke runs into another.
const NECK_TURN = { min: 40, max: 140 }
const NECK_SIZE = { min: 0.3, max: 1.2 }
const NECK_SAMPLES = [0.1, 0.3, 0.5, 0.7, 0.9]

// Inner corners that face each other through ink, as at both sides of a joint.
const listNecks = (edges: Edge[], stemSize: number): Neck[] => {
  let first = 0
  const corners = edges.flatMap(({ path, from, to }, index) => {
    if (edges[first]!.path !== path) first = index
    const last =
      index > first
        ? index - 1
        : edges.findLastIndex((one) => one.path === path)
    const [into, out] = [
      minus(edges[last]!.to, edges[last]!.from),
      minus(to, from),
    ]
    const isInner = dot(out, edges[last]!.normal) > 0
    const turn = Math.abs(turnTo(into, out))
    return isInner && turn >= NECK_TURN.min && turn <= NECK_TURN.max
      ? [{ index, at: from }]
      : []
  })
  return corners.flatMap((one, index) =>
    corners.slice(0, index).flatMap((other): Neck[] => {
      const across = minus(other.at, one.at)
      const size = lengthOf(across)
      // Along the side of a counter there is ink on one side only.
      const isInk = (share: number, side: number) =>
        windingAt(edges, {
          x: one.at.x + across.x * share - (across.y / size) * side,
          y: one.at.y + across.y * share + (across.x / size) * side,
        }) !== 0
      const isNeck =
        size >= stemSize * NECK_SIZE.min &&
        size <= stemSize * NECK_SIZE.max &&
        NECK_SAMPLES.every((share) => isInk(share, 0.5) && isInk(share, -0.5))
      return isNeck
        ? [
            {
              ends: [one.index, other.index],
              size,
              along: { x: across.x / size, y: across.y / size },
            },
          ]
        : []
    })
  )
}

export const readContacts = (edges: Edge[], stemSize: number) => ({
  ink: readInk(edges, stemSize),
  necks: listNecks(edges, stemSize),
  stemSize,
})

export type Contacts = ReturnType<typeof readContacts>

export const compareContacts = (
  { ink, necks, stemSize }: Contacts,
  placed: Lines,
  factor: Point
) => {
  const now = readInk(placed, stemSize)
  const isHeavier = now.area > ink.area
  // Only thinner strokes come apart. More weight at most moves them by a unit.
  const isThinner = factor.x < 1 || factor.y < 1
  const narrowest = necks.reduce((least, { ends, size, along }) => {
    const across = minus(placed[ends[1]]!.from, placed[ends[0]]!.from)
    const wanted = size * blendByDirection(along, factor.x, factor.y)
    return wanted < size ? Math.min(least, dot(across, along) / wanted) : least
  }, 1)
  return {
    // The area of ink that turned inside out.
    turned: now.turned - ink.turned,
    // How much is left of the narrowest joint, next to what it should have.
    narrowest,
    // A counter goes when its strokes meet, or when one of them opens.
    isTouching:
      now.seen.pieces < ink.seen.pieces ||
      now.seen.counters > ink.seen.counters ||
      (now.seen.counters < ink.seen.counters && isHeavier),
    isApart:
      isThinner &&
      (now.drawn.pieces > ink.drawn.pieces ||
        (now.drawn.counters < ink.drawn.counters && !isHeavier)),
  }
}
