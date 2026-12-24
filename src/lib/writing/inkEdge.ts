// The edge of everything a round nib covered, however often the stroke runs
// over itself. It comes from how far each place is from the ink, so unlike the
// two sides of a line it cannot cross itself.

import {
  cross,
  directionOf,
  distance,
  mix,
  subtract,
  turnBetween,
  type Point,
} from '@/lib/curves/bezier'
import {
  intersectLines,
  leftOf,
  type Side,
  type SidePoint,
} from '@/lib/strokes/sides'
import { markExtremes, snapToAxis } from '@/lib/strokes/strokeSides'
import type { Ink, InkPlace } from '@/lib/writing/ink'

interface EdgePlace extends Point {
  // Points away from the ink.
  normal: Point
  // The part of the ink that is nearest.
  part: number
  isOnCut: boolean
}

interface Cut {
  at: Point
  // Points away from the ink.
  normal: Point
}

interface Part {
  from: InkPlace
  to: InkPlace
  length: number
  cuts: Cut[]
}

const makeParts = ({ places, cuts }: Ink): Part[] => {
  const first = places[0]!
  const last = places.at(-1)!
  const pairs = places.slice(1).map((to, index) => [places[index]!, to])
  const lengths = [0]
  for (const [from, to] of pairs) {
    lengths.push(lengths.at(-1)! + distance(from!, to!))
  }
  const total = lengths.at(-1)!
  const ends = cuts && [
    {
      at: first,
      normal: { x: -cuts.start.x, y: -cuts.start.y },
      isNear: (index: number) => lengths[index]! < first.radius * 1.5,
    },
    {
      at: last,
      normal: cuts.end,
      isNear: (index: number) =>
        total - lengths[index + 1]! < last.radius * 1.5,
    },
  ]
  return (pairs.length > 0 ? pairs : [[first, first]]).map(
    ([from, to], index) => ({
      from: from!,
      to: to!,
      length: distance(from!, to!),
      cuts: ends?.filter(({ isNear }) => isNear(index)) ?? [],
    })
  )
}

// Below zero inside the ink.
const measurePart = (
  { from, to, length, cuts }: Part,
  { x, y }: Point
): { away: number; normal: Point; isOnCut: boolean } => {
  let t = 0
  const grow = length > 0 ? (to.radius - from.radius) / length : 0
  if (Math.abs(grow) >= 1 || length === 0) {
    t = to.radius > from.radius ? 1 : 0
  } else {
    const [ux, uy] = [(to.x - from.x) / length, (to.y - from.y) / length]
    const [dx, dy] = [x - from.x, y - from.y]
    const beside = Math.abs(ux * dy - uy * dx)
    const ahead = ux * dx + uy * dy
    const place = ahead + (grow * beside) / Math.sqrt(1 - grow * grow)
    t = Math.min(1, Math.max(0, place / length))
  }
  const cx = from.x + (to.x - from.x) * t
  const cy = from.y + (to.y - from.y) * t
  const off = Math.hypot(x - cx, y - cy)
  let away = off - (from.radius + (to.radius - from.radius) * t)
  let normal =
    off > 1e-9 ? { x: (x - cx) / off, y: (y - cy) / off } : { x: 0, y: 1 }
  let isOnCut = false
  for (const cut of cuts) {
    const beyond = (x - cut.at.x) * cut.normal.x + (y - cut.at.y) * cut.normal.y
    if (beyond > away) {
      away = beyond
      normal = cut.normal
      isOnCut = true
    }
  }
  return { away, normal, isOnCut }
}

const MAX_CELLS = 1_500_000

const makeGrid = ({ places }: Ink, parts: Part[], fineness: number) => {
  const widest = Math.max(...places.map(({ radius }) => radius))
  const xs = places.map(({ x }) => x)
  const ys = places.map(({ y }) => y)
  const spanOf = (values: number[]) =>
    Math.max(...values) - Math.min(...values) + 2 * widest
  const cell = Math.max(
    fineness,
    Math.sqrt((spanOf(xs) * spanOf(ys)) / MAX_CELLS)
  )
  const margin = widest + 3 * cell
  // A grid off the whole units has no node right on a straight edge.
  const left = Math.min(...xs) - margin + 0.137
  const bottom = Math.min(...ys) - margin + 0.291
  const columns = Math.ceil((Math.max(...xs) + margin - left) / cell) + 1
  const rows = Math.ceil((Math.max(...ys) + margin - bottom) / cell) + 1
  const away = new Float32Array(columns * rows).fill(Infinity)
  const owners = new Int32Array(columns * rows).fill(-1)
  parts.forEach((part, index) => {
    const { from, to } = part
    const reach = Math.max(from.radius, to.radius) + 2 * cell
    const toColumn = (x: number) => (x - left) / cell
    const toRow = (y: number) => (y - bottom) / cell
    const firstColumn = Math.ceil(toColumn(Math.min(from.x, to.x) - reach))
    const lastColumn = Math.floor(toColumn(Math.max(from.x, to.x) + reach))
    const firstRow = Math.ceil(toRow(Math.min(from.y, to.y) - reach))
    const lastRow = Math.floor(toRow(Math.max(from.y, to.y) + reach))
    const point = { x: 0, y: 0 }
    for (let row = Math.max(0, firstRow); row <= lastRow; row += 1) {
      if (row >= rows) break
      point.y = bottom + row * cell
      for (let at = Math.max(0, firstColumn); at <= lastColumn; at += 1) {
        if (at >= columns) break
        point.x = left + at * cell
        const node = row * columns + at
        const found = measurePart(part, point).away
        if (found < away[node]!) {
          away[node] = found
          owners[node] = index
        }
      }
    }
  })
  return { away, owners, columns, rows, cell, left, bottom }
}

type Grid = ReturnType<typeof makeGrid>

// Walks round each edge with the ink on its left. The line between two nodes is
// named by twice its first node, with 1 added if it goes up.
const listRings = ({ away, columns, rows }: Grid): number[][] => {
  const next = new Map<number, number>()
  const isInk = (node: number) => away[node]! < 0
  for (let row = 0; row < rows - 1; row += 1) {
    for (let column = 0; column < columns - 1; column += 1) {
      const a = row * columns + column
      const [b, c, d] = [a + 1, a + columns + 1, a + columns]
      const [inA, inB, inC, inD] = [isInk(a), isInk(b), isInk(c), isInk(d)]
      if (inA === inB && inB === inC && inC === inD) continue
      const sides = [
        { edge: 2 * a, from: inA, to: inB },
        { edge: 2 * b + 1, from: inB, to: inC },
        { edge: 2 * d, from: inC, to: inD },
        { edge: 2 * a + 1, from: inD, to: inA },
      ]
      // Round the cell, the ink ends at one side and begins at another.
      const ends = sides.filter(({ from, to }) => from && !to)
      const starts = sides.filter(({ from, to }) => !from && to)
      if (ends.length === 1) {
        next.set(ends[0]!.edge, starts[0]!.edge)
        continue
      }
      const middle = away[a]! + away[b]! + away[c]! + away[d]!
      const order = sides.map(({ edge }) => edge)
      for (const { edge } of ends) {
        const at = order.indexOf(edge)
        next.set(edge, order[(at + (middle < 0 ? 1 : 3)) % 4]!)
      }
    }
  }
  const rings: number[][] = []
  while (next.size > 0) {
    const start = next.keys().next().value!
    const ring: number[] = []
    let edge: number | undefined = start
    while (edge !== undefined && next.has(edge)) {
      ring.push(edge)
      const following: number = next.get(edge)!
      next.delete(edge)
      edge = following
    }
    if (edge === start) rings.push(ring)
  }
  return rings
}

const NEIGHBOURS = 4

const makePlacer = (parts: Part[], grid: Grid) => {
  const { away, owners, columns, cell, left, bottom } = grid
  const place = (point: Point, near: Set<number>): EdgePlace => {
    let at = { x: point.x, y: point.y }
    let normal = { x: 0, y: 1 }
    let part = 0
    let isOnCut = false
    for (let round = 0; round < 3; round += 1) {
      let least = Infinity
      for (const index of near) {
        const found = measurePart(parts[index]!, at)
        if (found.away < least) {
          least = found.away
          normal = found.normal
          isOnCut = found.isOnCut
          part = index
        }
      }
      at = { x: at.x - normal.x * least, y: at.y - normal.y * least }
    }
    return { ...at, normal, part, isOnCut }
  }
  const addNear = (near: Set<number>, index: number) => {
    const to = Math.min(parts.length - 1, index + NEIGHBOURS)
    for (let at = Math.max(0, index - NEIGHBOURS); at <= to; at += 1) {
      near.add(at)
    }
  }
  const placeOnEdge = (edge: number): EdgePlace => {
    const node = edge >> 1
    const isUp = edge % 2 === 1
    const other = node + (isUp ? columns : 1)
    const near = new Set<number>()
    for (const start of [node, other]) {
      for (const step of [0, -1, 1, -columns, columns]) {
        const owner = owners[start + step] ?? -1
        if (owner >= 0 && !near.has(owner)) addNear(near, owner)
      }
    }
    const share = away[node]! / (away[node]! - away[other]!)
    const t = Number.isFinite(share) ? share : 0.5
    return place(
      {
        x: left + ((node % columns) + (isUp ? 0 : t)) * cell,
        y: bottom + (Math.floor(node / columns) + (isUp ? t : 0)) * cell,
      },
      near
    )
  }
  const placeBetween = (one: EdgePlace, other: EdgePlace): EdgePlace => {
    const near = new Set<number>()
    addNear(near, one.part)
    addNear(near, other.part)
    const middle = mix(one, other, 0.5)
    // At a small tip the middle can lie nearer to its other side.
    const out = directionOf({ x: 0, y: 0 }, mix(one.normal, other.normal, 0.5))
    const push = out ? distance(one, other) / 4 : 0
    return place(
      out ? { x: middle.x + out.x * push, y: middle.y + out.y * push } : middle,
      near
    )
  }
  return { placeOnEdge, placeBetween }
}

type Placer = ReturnType<typeof makePlacer>

const directionOfEdge = ({ normal }: EdgePlace) => leftOf(normal)

// In degrees.
const CORNER = 20
const FINE_TURN = 12
const MAX_DEPTH = 6

const isCornerBetween = (one: EdgePlace, other: EdgePlace) => {
  const [from, to] = [directionOfEdge(one), directionOfEdge(other)]
  if (turnBetween(from, to) < CORNER) return false
  // Round ink only has corners that point inwards.
  return cross(from, to) < 0 || one.isOnCut !== other.isOnCut
}

// A small tip is passed in a few steps, which says too little about it.
const refineTurn = (
  one: EdgePlace,
  other: EdgePlace,
  placer: Placer,
  depth = 0
): EdgePlace[] => {
  if (
    depth === MAX_DEPTH ||
    turnBetween(directionOfEdge(one), directionOfEdge(other)) < FINE_TURN ||
    distance(one, other) < 0.2 ||
    isCornerBetween(one, other)
  ) {
    return []
  }
  const middle = placer.placeBetween(one, other)
  return [
    ...refineTurn(one, middle, placer, depth + 1),
    middle,
    ...refineTurn(middle, other, placer, depth + 1),
  ]
}

const toSidePoint = (place: EdgePlace, u: number): SidePoint => {
  const direction = snapToAxis(directionOfEdge(place))
  return { x: place.x, y: place.y, direction, heading: direction, u }
}

const findCorner = (one: EdgePlace, other: EdgePlace): Point => {
  const found = intersectLines(
    one,
    directionOfEdge(one),
    other,
    directionOfEdge(other)
  )
  const reach = 3 * distance(one, other)
  return found && found.first >= 0 && found.second <= 0 && found.first < reach
    ? found.point
    : mix(one, other, 0.5)
}

const findTurn = (
  one: EdgePlace,
  other: EdgePlace,
  axis: 'x' | 'y',
  placer: Placer
): EdgePlace => {
  let [from, to] = [one, other]
  const sign = Math.sign(directionOfEdge(one)[axis])
  for (let round = 0; round < 12; round += 1) {
    const middle = placer.placeBetween(from, to)
    const value = directionOfEdge(middle)[axis]
    if (Math.abs(value) < 1e-4) return middle
    if (Math.sign(value) === sign) from = middle
    else to = middle
  }
  return from
}

const turnsBack = (one: EdgePlace, other: EdgePlace, axis: 'x' | 'y') =>
  snapToAxis(directionOfEdge(one))[axis] *
    snapToAxis(directionOfEdge(other))[axis] <
  0

const STRAIGHT_TURN = 0.02
const LONG = 80
const NEAR_KNOT = 30

// A curve that goes on straight cannot be drawn well as one piece with it.
const markStraights = (points: SidePoint[]) => {
  const knots = points.filter(({ knot }) => knot)
  const mark = (point: SidePoint) => {
    if (knots.every((knot) => distance(knot, point) > NEAR_KNOT)) {
      point.knot = 'joint'
    }
  }
  let from = 0
  for (let index = 1; index <= points.length; index += 1) {
    const point = points[index]
    const isOn =
      point &&
      turnBetween(points[from]!.direction, point.direction) < STRAIGHT_TURN
    if (isOn) continue
    const to = index - 1
    if (distance(points[from]!, points[to]!) >= LONG) {
      mark(points[from]!)
      mark(points[to]!)
    }
    from = to > from ? to : index
  }
  return points
}

const traceRing = (edges: number[], placer: Placer): Side[] => {
  const rough = edges.map(placer.placeOnEdge)
  const ring = rough.flatMap((place, index) => [
    place,
    ...refineTurn(place, rough[(index + 1) % rough.length]!, placer),
  ])
  const sides: SidePoint[][] = [[]]
  let firstTurn = 0
  ring.forEach((place, index) => {
    const next = ring[(index + 1) % ring.length]!
    const side = sides.at(-1)!
    side.push(toSidePoint(place, index))
    if (isCornerBetween(place, next)) {
      const corner = findCorner(place, next)
      side.push({ ...toSidePoint(place, index + 0.5), ...corner })
      sides.push([{ ...toSidePoint(next, index + 0.5), ...corner }])
      return
    }
    for (const axis of ['x', 'y'] as const) {
      if (!turnsBack(place, next, axis)) continue
      const turn = toSidePoint(findTurn(place, next, axis, placer), index + 0.5)
      const other = axis === 'x' ? 'y' : 'x'
      const direction = { x: 0, y: 0 }
      direction[other] = Math.sign(turn.direction[other]) || 1
      side.push({ ...turn, direction, heading: direction })
      if (sides.length === 1) firstTurn ||= side.length - 1
    }
  })
  const toSide = (points: SidePoint[]): Side => ({
    points: markStraights(markExtremes(points)),
    isStraight: false,
  })
  if (sides.length === 1) {
    // Without a corner it begins where it turns back.
    const points = sides[0]!
    const inOrder = [...points.slice(firstTurn), ...points.slice(0, firstTurn)]
    return [toSide([...inOrder, { ...inOrder[0]! }])]
  }
  const open = sides.pop()!
  return [[...open, ...sides[0]!], ...sides.slice(1)].map(toSide)
}

const measureRing = (edges: Point[]) => {
  const origin = edges[0]!
  let area = 0
  let length = 0
  edges.forEach((point, index) => {
    const next = edges[(index + 1) % edges.length]!
    area += cross(subtract(point, origin), subtract(next, origin)) / 2
    length += distance(point, next)
  })
  return { area, length }
}

// Thinner holes are only where two edges nearly touch.
const MIN_HOLE = 3

// The contours, each as the sides between its corners. Holes run the other way.
export const traceInk = (ink: Ink, fineness = 3): Side[][] => {
  const parts = makeParts(ink)
  const grid = makeGrid(ink, parts, fineness)
  const placer = makePlacer(parts, grid)
  return listRings(grid).flatMap((edges) => {
    const sides = traceRing(edges, placer)
    const { area, length } = measureRing(sides.flatMap(({ points }) => points))
    return area > 0 || (-area * 4) / length >= MIN_HOLE ? [sides] : []
  })
}

// How far a place is from the ink, below zero inside.
export const measureInk = (ink: Ink) => {
  const parts = makeParts(ink)
  return (point: Point) =>
    parts.reduce(
      (least, part) => Math.min(least, measurePart(part, point).away),
      Infinity
    )
}
