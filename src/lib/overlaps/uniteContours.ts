import {
  arrange,
  findNearest,
  flatten,
  getPart,
  makeEdge,
  type Curve,
  type Edge,
  type Source,
} from '@/lib/overlaps/arrangement'

const MAX_PASSES = 4
const CLEAR_DISTANCE = 0.25
// Narrower ones are left over from rounding.
const MIN_MEAN_WIDTH = 1
const STRAIGHT = 0.5
const STRAIGHT_JOIN = 0.3
const TINY_LENGTH = 2
const SCAN_LINES = 32
const MAX_MOVE = 1.5
const MIN_LOSS = 0.5
const MAX_AREA_ERROR = 0.0002
const MAX_SHIFT = 1
const NEIGHBOURS = [-1, 0, 1].flatMap((dx) =>
  [-1, 0, 1].flatMap((dy) => (dx || dy ? [[dx, dy]] : []))
)

export type UniteResult =
  | { status: 'clean' }
  | { status: 'united'; contours: Curve[][] }
  | { status: 'failed' }

// An edge that has the ink on its left, which can be against its source.
interface Side {
  edge: Edge
  isReversed: boolean
}

const reverse = (points: number[]) => {
  const reversed: number[] = []
  for (let at = points.length - 2; at >= 0; at -= 2) {
    reversed.push(points[at], points[at + 1])
  }
  return reversed
}

const startOf = ({ edge, isReversed }: Side) =>
  isReversed ? edge.end : edge.start
const endOf = ({ edge, isReversed }: Side) =>
  isReversed ? edge.start : edge.end

const getArea = (line: number[]) => {
  let area = 0
  for (let at = 0; at + 3 < line.length; at += 2) {
    area += line[at] * line[at + 3] - line[at + 2] * line[at + 1]
  }
  return area / 2
}

const listSources = (contours: Curve[][]): Source[] =>
  contours.flatMap((curves, contour) =>
    curves.map((curve) => ({ curve, contour }))
  )

// Counts the ink on both sides of an edge, looking from its middle along the
// axis that it crosses more squarely.
const getWinding = (edges: Edge[], edge: Edge) => {
  const { line } = edge
  const count = line.length / 2 - 1
  let best = { clearance: -1, left: 0, right: 0 }
  for (const place of [0.5, 0.31, 0.69, 0.13, 0.87]) {
    const own = Math.min(count - 1, Math.floor(place * count))
    const t = count === 1 ? place : 0.5
    const dx = line[own * 2 + 2] - line[own * 2]
    const dy = line[own * 2 + 3] - line[own * 2 + 1]
    const along = Math.abs(dy) >= Math.abs(dx) ? 0 : 1
    const across = 1 - along
    const point = [line[own * 2] + dx * t, line[own * 2 + 1] + dy * t]
    let clearance = Infinity
    let beyond = 0
    for (const other of edges) {
      const isOutside =
        along === 0
          ? other.yMin > point[1] ||
            other.yMax < point[1] ||
            other.xMax < point[0] - CLEAR_DISTANCE
          : other.xMin > point[0] ||
            other.xMax < point[0] ||
            other.yMax < point[1] - CLEAR_DISTANCE
      if (isOutside) continue
      const points = other.line
      for (let index = 0; index < points.length / 2 - 1; index += 1) {
        if (other === edge && index === own) continue
        const from = points[index * 2 + across]
        const to = points[index * 2 + 2 + across]
        if (from <= point[across] === to <= point[across]) continue
        const place = (point[across] - from) / (to - from)
        const at =
          points[index * 2 + along] +
          (points[index * 2 + 2 + along] - points[index * 2 + along]) * place
        clearance = Math.min(clearance, Math.abs(at - point[along]))
        if (at > point[along]) {
          const isUpwards = to > from === (along === 0)
          beyond += isUpwards ? other.count : -other.count
        }
      }
    }
    if (clearance > best.clearance) {
      // Whether the side that was looked to is on the right of the edge.
      const isRight = along === 0 ? dy > 0 : dx < 0
      best = isRight
        ? { clearance, left: beyond + edge.count, right: beyond }
        : { clearance, left: beyond, right: beyond - edge.count }
    }
    if (best.clearance > CLEAR_DISTANCE) break
  }
  return best
}

// Edges can leave a vertex in almost the same direction, so this looks a bit
// further along them.
const getAngle = (line: number[], reach: number) => {
  let left = reach
  for (let at = 0; at + 3 < line.length; at += 2) {
    const dx = line[at + 2] - line[at]
    const dy = line[at + 3] - line[at + 1]
    const size = Math.hypot(dx, dy)
    if (size >= left || at + 5 >= line.length) {
      const t = size === 0 ? 0 : Math.min(1, left / size)
      return Math.atan2(
        line[at + 1] + dy * t - line[1],
        line[at] + dx * t - line[0]
      )
    }
    left -= size
  }
  return 0
}

const getLength = (line: number[]) => {
  let length = 0
  for (let at = 0; at + 3 < line.length; at += 2) {
    length += Math.hypot(line[at + 2] - line[at], line[at + 3] - line[at + 1])
  }
  return length
}

const FULL_TURN = Math.PI * 2

const turnRight = (from: number, to: number) => {
  const turned = (from - to) % FULL_TURN
  return turned <= 1e-9 ? turned + FULL_TURN : turned
}

const lineFrom = (side: Side) =>
  side.isReversed ? reverse(side.edge.line) : side.edge.line

const lineBack = (side: Side) =>
  side.isReversed ? side.edge.line : reverse(side.edge.line)

// A crossing right beside a corner has no whole unit of its own, so the ink
// around such a tiny edge can be counted wrong. Its ends tell.
const closeGaps = (edges: Edge[], sides: Side[]) => {
  const missing = new Map<number, number>()
  const add = (key: number, count: number) =>
    missing.set(key, (missing.get(key) ?? 0) + count)
  for (const side of sides) {
    add(startOf(side), 1)
    add(endOf(side), -1)
  }
  if ([...missing.values()].every((count) => count === 0)) return sides
  const used = new Map(sides.map((side) => [side.edge, side]))
  for (const edge of edges) {
    if (getLength(edge.line) > TINY_LENGTH) continue
    for (const isReversed of [false, true]) {
      const side = { edge, isReversed }
      const before = used.get(edge)
      const count = Math.min(
        -(missing.get(startOf(side)) ?? 0),
        missing.get(endOf(side)) ?? 0,
        before ? 2 : 1
      )
      if (count <= 0 || before?.isReversed === isReversed) continue
      add(startOf(side), count)
      add(endOf(side), -count)
      if (before && count === 1) used.delete(edge)
      else used.set(edge, side)
    }
  }
  return [...used.values()]
}

const link = (sides: Side[]): Side[][] | null => {
  const leaving = new Map<number, Side[]>()
  for (const side of sides) {
    const key = startOf(side)
    leaving.set(key, [...(leaving.get(key) ?? []), side])
  }
  const next = new Map<Side, Side>()
  const taken = new Set<Side>()
  for (const side of sides) {
    const choices = leaving.get(endOf(side))
    if (!choices) return null
    let [choice] = choices
    if (choices.length > 1) {
      const reach =
        Math.min(
          ...[side, ...choices].map(({ edge }) => getLength(edge.line))
        ) / 2
      const back = getAngle(lineBack(side), reach)
      let least = Infinity
      for (const candidate of choices) {
        const turned = turnRight(back, getAngle(lineFrom(candidate), reach))
        if (turned < least) {
          least = turned
          choice = candidate
        }
      }
    }
    if (taken.has(choice)) return null
    taken.add(choice)
    next.set(side, choice)
  }
  const cycles: Side[][] = []
  for (const first of sides) {
    if (!next.has(first)) continue
    const cycle: Side[] = []
    let side: Side | undefined = first
    while (side) {
      cycle.push(side)
      const following: Side | undefined = next.get(side)
      next.delete(side)
      side = following && next.has(following) ? following : undefined
    }
    cycles.push(cycle)
  }
  return cycles
}

const isContinued = (side: Side, after: Side) =>
  side !== after &&
  side.edge.source === after.edge.source &&
  side.isReversed === after.isReversed &&
  (side.isReversed
    ? side.edge.from === after.edge.to
    : side.edge.to === after.edge.from)

const toPoint = (points: number[], at: number) =>
  [points.at(at)!, points.at(at + 1)!] as const

const joinSides = (sources: Source[], side: Side, after: Side): Side => {
  const [first, last] = side.isReversed ? [after, side] : [side, after]
  const { source, count } = side.edge
  const { from, curve } = first.edge
  const { to, curve: lastCurve } = last.edge
  // An outer end can be off the source, so the whole source needs both.
  const edge = makeEdge(
    sources[source],
    source,
    from,
    to,
    toPoint(curve, 0),
    toPoint(lastCurve, -2)
  )
  return { edge: { ...edge, count }, isReversed: side.isReversed }
}

// Takes the cuts away that turned out not to be needed.
const restore = (sources: Source[], cycle: Side[], isBranched: Set<number>) => {
  const kept: Side[] = []
  for (const side of cycle) {
    const before = kept.at(-1)
    if (before && isContinued(before, side) && !isBranched.has(startOf(side))) {
      kept[kept.length - 1] = joinSides(sources, before, side)
    } else {
      kept.push(side)
    }
  }
  const last = kept.at(-1)!
  if (
    kept.length > 1 &&
    isContinued(last, kept[0]) &&
    !isBranched.has(startOf(kept[0]))
  ) {
    kept[0] = joinSides(sources, last, kept[0])
    kept.pop()
  }
  return kept
}

// Whether a side ends, or begins, at a corner that somebody drew.
const isCorner = ({ edge, isReversed }: Side, atEnd: boolean) => {
  const place = isReversed === atEnd ? edge.from : edge.to
  return place === 0 || place === 1
}

const moveEnd = (
  sources: Source[],
  { edge, isReversed }: Side,
  atEnd: boolean,
  point: readonly [number, number]
): Side => {
  const { source, from, to, curve, count } = edge
  const start = [curve[0], curve[1]] as const
  const end = [curve.at(-2)!, curve.at(-1)!] as const
  const ends = isReversed === atEnd ? [point, end] : [start, point]
  const moved = makeEdge(sources[source], source, from, to, ends[0], ends[1])
  return { edge: { ...moved, count }, isReversed }
}

// How much more ink there is than between the sources themselves.
const getAreaError = (sources: Source[], cycle: Side[]) => {
  const lines = cycle.map(({ edge, isReversed }) => {
    const { curve } = sources[edge.source]
    const line = flatten(getPart(curve, edge.from, edge.to))
    return isReversed ? reverse(line) : line
  })
  return cycle.reduce((sum, side, index) => {
    const line = lines[index]
    const next = lines[(index + 1) % lines.length]
    const gap = [...line.slice(-2), next[0], next[1]]
    return sum + getArea(lineFrom(side)) - getArea(line) - getArea(gap)
  }, 0)
}

// Crossings have to move to whole units, which tilts long strokes a little and
// changes how much ink there is. The unit beside it can make up for others.
const balance = (
  sources: Source[],
  cycle: Side[],
  isBranched: Set<number>,
  areaError: number,
  allowed: number
) => {
  const sides = [...cycle]
  let error = areaError
  for (let index = 0; index < sides.length; index += 1) {
    if (Math.abs(error) <= allowed) break
    const next = (index + 1) % sides.length
    const side = sides[index]
    const after = sides[next]
    if (
      next === index ||
      isBranched.has(startOf(after)) ||
      isCorner(side, true) ||
      isCorner(after, false)
    ) {
      continue
    }
    const [x, y] = lineFrom(after)
    const own = getArea(lineFrom(side)) + getArea(lineFrom(after))
    const outlines = [side, after].map(({ edge }) =>
      flatten(sources[edge.source].curve)
    )
    const start = error
    for (const [dx, dy] of NEIGHBOURS) {
      const point = [x + dx, y + dy] as const
      const isNear = outlines.every(
        (line) => findNearest(line, ...point).distance <= MAX_SHIFT
      )
      if (!isNear) continue
      const moved = moveEnd(sources, side, true, point)
      const movedAfter = moveEnd(sources, after, false, point)
      const left =
        start + getArea(lineFrom(moved)) + getArea(lineFrom(movedAfter)) - own
      if (Math.abs(left) >= Math.abs(error)) continue
      error = left
      sides[index] = moved
      sides[next] = movedAfter
    }
  }
  return { sides, error }
}

const isStraight = (curve: Curve) => {
  if (curve.length === 4) return true
  const chord = [...curve.slice(0, 2), ...curve.slice(-2)]
  for (let at = 2; at < curve.length - 2; at += 2) {
    if (findNearest(chord, curve[at], curve[at + 1]).distance > STRAIGHT) {
      return false
    }
  }
  return true
}

interface Piece {
  curve: Curve
  // The sources that it begins and ends with.
  first: number
  last: number
  isWhole: boolean
}

const toPieces = (cycle: Side[]): Piece[] =>
  cycle.map(({ edge, isReversed }) => {
    const isWhole = edge.from === 0 && edge.to === 1
    const curve = isReversed ? reverse(edge.curve) : edge.curve
    return {
      curve:
        !isWhole && isStraight(curve)
          ? [...curve.slice(0, 2), ...curve.slice(-2)]
          : curve,
      first: edge.source,
      last: edge.source,
      isWhole,
    }
  })

const hasEnd = ({ curve }: Source, x: number, y: number) =>
  (curve[0] === x && curve[1] === y) ||
  (curve.at(-2) === x && curve.at(-1) === y)

// Only where contours met: points that somebody drew on a line stay.
const isInLine = (sources: Source[], before: Piece, after: Piece) => {
  if (before.curve.length > 4 || after.curve.length > 4) return false
  const [x0, y0, x1, y1] = before.curve
  const [, , x2, y2] = after.curve
  const left = sources[before.last]
  const right = sources[after.first]
  const isDrawn =
    left.contour === right.contour &&
    hasEnd(left, x1, y1) &&
    hasEnd(right, x1, y1)
  if (left === right || isDrawn) return false
  const dx = x2 - x0
  const dy = y2 - y0
  return (
    (x1 - x0) * (x2 - x1) + (y1 - y0) * (y2 - y1) > 0 &&
    Math.abs((x1 - x0) * dy - (y1 - y0) * dx) <
      STRAIGHT_JOIN * Math.hypot(dx, dy)
  )
}

const joinLines = (sources: Source[], pieces: Piece[]) => {
  const kept: Piece[] = []
  const join = (before: Piece, after: Piece): Piece => ({
    curve: [...before.curve.slice(0, 2), ...after.curve.slice(2)],
    first: before.first,
    last: after.last,
    isWhole: false,
  })
  for (const piece of pieces) {
    const before = kept.at(-1)
    if (before && isInLine(sources, before, piece)) {
      kept[kept.length - 1] = join(before, piece)
    } else {
      kept.push(piece)
    }
  }
  while (kept.length > 3 && isInLine(sources, kept.at(-1)!, kept[0])) {
    kept[0] = join(kept.pop()!, kept[0])
  }
  return kept
}

// TrueType leaves out a point halfway between two controls. Any other point has
// to be at whole units.
const roundEnds = (pieces: Piece[]) => {
  const curves = pieces.map(({ curve }) => curve)
  curves.forEach((curve, index) => {
    const x = curve[0]
    const y = curve[1]
    if (Number.isInteger(x) && Number.isInteger(y)) return
    const previous = (index || curves.length) - 1
    const before = curves[previous]
    const isImplied =
      before.length === 6 &&
      curve.length === 6 &&
      before[2] + curve[2] === x * 2 &&
      before[3] + curve[3] === y * 2
    if (isImplied) return
    const end = [Math.round(x), Math.round(y)]
    curves[previous] = [...before.slice(0, -2), ...end]
    curves[index] = [...end, ...curves[index].slice(2)]
  })
  return curves
}

const isTiny = (curves: Curve[]) => {
  const line = curves.flatMap((curve) => flatten(curve).slice(0, -2))
  line.push(line[0], line[1])
  return 2 * Math.abs(getArea(line)) < MIN_MEAN_WIDTH * getLength(line)
}

// Contours that only touch each other can stay. Those that cross at a vertex
// have their ends in turns around it.
const crossesItself = (sources: Source[], edges: Edge[]) => {
  const byPlace = [...edges].sort(
    (left, right) => left.source - right.source || left.from - right.from
  )
  const visits = new Map<number, [Edge, Edge][]>()
  for (let index = 0; index < byPlace.length; ) {
    const { contour } = sources[byPlace[index].source]
    let last = index
    while (
      last + 1 < byPlace.length &&
      sources[byPlace[last + 1].source].contour === contour
    ) {
      last += 1
    }
    for (let at = index; at <= last; at += 1) {
      const edge = byPlace[at]
      const before = byPlace[at === index ? last : at - 1]
      if (before.end !== edge.start) return true
      const list = visits.get(edge.start) ?? []
      list.push([before, edge])
      visits.set(edge.start, list)
    }
    index = last + 1
  }
  for (const list of visits.values()) {
    if (list.length < 2) continue
    const reach =
      Math.min(...list.flat().map(({ line }) => getLength(line))) / 2
    const ends = list.map(([before, after]) => [
      getAngle(reverse(before.line), reach),
      getAngle(after.line, reach),
    ])
    for (const [index, [from, to]] of ends.entries()) {
      const isBetween = (angle: number) =>
        turnRight(from, angle) < turnRight(from, to)
      for (const [left, right] of ends.slice(index + 1)) {
        if (isBetween(left) !== isBetween(right)) return true
      }
    }
  }
  return false
}

const unitePass = (contours: Curve[][]): UniteResult => {
  const sources = listSources(contours)
  const arrangement = arrange(sources)
  if (!arrangement) return { status: 'failed' }
  const { edges, isTouched } = arrangement

  let sides: Side[] = []
  const seen = new Set<number>()
  let isHidden = false
  for (const edge of edges) {
    if (!isTouched) {
      // Contours that do not meet are inside or outside as a whole.
      const { contour } = sources[edge.source]
      if (seen.has(contour)) continue
      seen.add(contour)
    }
    const { left, right } = getWinding(edges, edge)
    if ((left === 0) === (right === 0)) isHidden = true
    else sides.push({ edge, isReversed: left === 0 })
  }
  if (!isTouched) {
    if (!isHidden) return { status: 'clean' }
    const shown = new Set(sides.map(({ edge }) => sources[edge.source].contour))
    return {
      status: 'united',
      contours: contours.filter((_, contour) => shown.has(contour)),
    }
  }
  const isWhole = !isHidden && edges.every(({ count }) => count === 1)
  if (isWhole && !crossesItself(sources, edges)) return { status: 'clean' }

  sides = closeGaps(edges, sides)
  const cycles = link(sides)
  if (!cycles) return { status: 'failed' }
  const starts = new Set<number>()
  const isBranched = new Set<number>()
  for (const side of sides) {
    const key = startOf(side)
    if (starts.has(key)) isBranched.add(key)
    starts.add(key)
  }
  const isBackwards =
    edges.reduce((sum, { line, count }) => sum + getArea(line) * count, 0) < 0
  const ink = sides.reduce((sum, side) => sum + getArea(lineFrom(side)), 0)
  const allowed = (ink * MAX_AREA_ERROR) / cycles.length
  let left = 0
  let balanced = cycles.map((cycle) => {
    const restored = restore(sources, cycle, isBranched)
    const own = getAreaError(sources, restored)
    const result = balance(sources, restored, isBranched, own, allowed)
    left += result.error
    return result.sides
  })
  if (Math.abs(left) > ink * MAX_AREA_ERROR) {
    // Others have to make up for contours without a point that can move.
    balanced = balanced.map((cycle) => {
      const result = balance(sources, cycle, isBranched, left, allowed)
      left = result.error
      return result.sides
    })
  }
  const united = balanced
    .map((cycle) => {
      const order = cycle.map(({ edge }) => edge.source + edge.from)
      const first = order.indexOf(Math.min(...order))
      return {
        first: order[first],
        pieces: toPieces([...cycle.slice(first), ...cycle.slice(0, first)]),
      }
    })
    .sort((left, right) => left.first - right.first)
    .map(({ pieces }) => {
      const isOld = pieces.every((piece) => piece.isWhole)
      return { isOld, curves: roundEnds(joinLines(sources, pieces)) }
    })
    .filter(({ isOld, curves }) => isOld || !isTiny(curves))
    .map(({ curves: [first, ...others] }) =>
      isBackwards
        ? [reverse(first), ...others.map(reverse).reverse()]
        : [first, ...others]
    )
  return { status: 'united', contours: united }
}

const toLines = (contours: Curve[][]) =>
  contours.flatMap((curves) => curves.map(flatten))

// Where the ink begins and ends on a straight line across the glyph.
const listInk = (lines: number[][], across: 0 | 1, place: number) => {
  const along = 1 - across
  const crossings: [number, number][] = []
  for (const line of lines) {
    for (let at = 0; at + 3 < line.length; at += 2) {
      const from = line[at + across]
      const to = line[at + 2 + across]
      if (from <= place === to <= place) continue
      const t = (place - from) / (to - from)
      crossings.push([
        line[at + along] + (line[at + 2 + along] - line[at + along]) * t,
        to > from ? 1 : -1,
      ])
    }
  }
  crossings.sort((left, right) => left[0] - right[0])
  const ends: number[] = []
  let winding = 0
  for (const [at, step] of crossings) {
    const before = winding
    winding += step
    if ((before === 0) !== (winding === 0)) ends.push(at)
  }
  return ends
}

// Compares the ink itself, so that a mistake above never reaches a file.
export const drawsTheSame = (before: Curve[][], after: Curve[][]) => {
  const old = toLines(before)
  const lines = toLines(after)
  const isNear = (outline: number[][], x: number, y: number) =>
    outline.some((line) => findNearest(line, x, y).distance <= MAX_MOVE)
  for (const across of [0, 1] as const) {
    let [least, most] = [Infinity, -Infinity]
    for (const line of old) {
      for (let at = across; at < line.length; at += 2) {
        least = Math.min(least, line[at])
        most = Math.max(most, line[at])
      }
    }
    for (let index = 0; index < SCAN_LINES; index += 1) {
      // An uneven fraction keeps off the nodes and straight edges.
      const place = least + ((most - least) * (index + 0.5137)) / SCAN_LINES
      const kept = listInk(lines, across, place)
      const ends = [...listInk(old, across, place), ...kept].sort(
        (left, right) => left - right
      )
      // Between every other two of these, only one of the outlines has ink.
      for (let at = 0; at + 1 < ends.length; at += 2) {
        const size = ends[at + 1] - ends[at]
        if (size <= MIN_LOSS) continue
        const middle = (ends[at] + ends[at + 1]) / 2
        const point = across === 1 ? [middle, place] : [place, middle]
        if (size > MAX_MOVE && !isNear(old, point[0], point[1])) return false
        // A thin stroke is all edge, so its ink has to be found again.
        const isLost = kept.filter((end) => end <= middle).length % 2 === 0
        if (isLost && !isNear(lines, point[0], point[1])) return false
      }
    }
  }
  return true
}

// Expects whole units, as a file holds them, or halves between two controls.
export const uniteContours = (contours: Curve[][]): UniteResult => {
  let current = contours
  for (let pass = 0; pass < MAX_PASSES; pass += 1) {
    const result = unitePass(current)
    if (result.status === 'failed') return result
    if (result.status === 'clean') {
      if (pass === 0) return result
      return drawsTheSame(contours, current)
        ? { status: 'united', contours: current }
        : { status: 'failed' }
    }
    current = result.contours
  }
  return { status: 'failed' }
}
