// Two, three or four points: a line, a quadratic or a cubic curve.
export type Curve = number[]

export interface Source {
  curve: Curve
  contour: number
}

// The part of a source between two vertices.
export interface Edge {
  source: number
  from: number
  to: number
  start: number
  end: number
  curve: Curve
  // The curve as short straight lines.
  line: number[]
  // How often the outline runs along here, against the edge if negative.
  count: number
  xMin: number
  yMin: number
  xMax: number
  yMax: number
  // Whether it was compared with the others that say so too.
  isChecked: boolean
}

interface Cut {
  at: number
  x: number
  y: number
}

const FLATNESS = 0.04
const MAX_LINES = 64
const MAX_ROUNDS = 10

// A vertex this close to an edge lies on it, as the file holds whole units.
const NEAR = 0.5
// An end this close to a crossing takes its place.
const NEAR_END = 0.8
const TWIN_DISTANCE = 1

// Vertices are at whole or, between two controls of TrueType, half units.
const KEY_ZERO = 2 ** 20
const KEY_SIZE = 2 ** 21
export const toKey = (x: number, y: number) =>
  (x * 2 + KEY_ZERO) * KEY_SIZE + y * 2 + KEY_ZERO

const isLine = (curve: Curve) => curve.length === 4

const countLines = (curve: Curve) => {
  if (isLine(curve)) return 1
  let bend = 0
  for (let at = 0; at + 5 < curve.length; at += 2) {
    bend = Math.max(
      bend,
      Math.hypot(
        curve[at] - 2 * curve[at + 2] + curve[at + 4],
        curve[at + 1] - 2 * curve[at + 3] + curve[at + 5]
      )
    )
  }
  const second = curve.length === 6 ? 2 * bend : 6 * bend
  return Math.min(
    MAX_LINES,
    Math.max(1, Math.ceil(Math.sqrt(second / (8 * FLATNESS))))
  )
}

export const flatten = (curve: Curve) => {
  const count = countLines(curve)
  if (count === 1) {
    return [curve[0], curve[1], curve.at(-2)!, curve.at(-1)!]
  }
  const line: number[] = []
  for (let index = 0; index <= count; index += 1) {
    const t = index / count
    const s = 1 - t
    if (curve.length === 6) {
      const [a, b, c] = [s * s, 2 * s * t, t * t]
      line.push(
        a * curve[0] + b * curve[2] + c * curve[4],
        a * curve[1] + b * curve[3] + c * curve[5]
      )
    } else {
      const [a, b, c, d] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t]
      line.push(
        a * curve[0] + b * curve[2] + c * curve[4] + d * curve[6],
        a * curve[1] + b * curve[3] + c * curve[5] + d * curve[7]
      )
    }
  }
  return line
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t

// The blossom of the curve gives the control points of any part of it.
const blossom = (
  curve: Curve,
  axis: 0 | 1,
  a: number,
  b: number,
  c: number
) => {
  const first = mix(curve[axis], curve[axis + 2], a)
  if (isLine(curve)) return first
  const second = mix(curve[axis + 2], curve[axis + 4], a)
  if (curve.length === 6) return mix(first, second, b)
  const third = mix(curve[axis + 4], curve[axis + 6], a)
  return mix(mix(first, second, b), mix(second, third, b), c)
}

export const getPart = (curve: Curve, from: number, to: number): Curve => {
  const part: Curve = []
  const last = curve.length / 2 - 2
  for (let index = 0; index <= last + 1; index += 1) {
    const a = index > last ? to : from
    const b = index > last - 1 ? to : from
    const c = index > last - 2 ? to : from
    part.push(blossom(curve, 0, a, b, c), blossom(curve, 1, a, b, c))
  }
  return part
}

export const makeEdge = (
  { curve: whole }: Source,
  source: number,
  from: number,
  to: number,
  start: readonly [number, number],
  end: readonly [number, number]
): Edge => {
  let curve = whole
  if (isLine(whole)) {
    curve = [...start, ...end]
  } else if (
    from > 0 ||
    to < 1 ||
    whole[0] !== start[0] ||
    whole[1] !== start[1] ||
    whole.at(-2) !== end[0] ||
    whole.at(-1) !== end[1]
  ) {
    const part = getPart(whole, from, to)
    const last = part.length - 2
    curve = part.map((value, index) => {
      const axis = index % 2
      if (index < 2) return start[axis]
      if (index >= last) return end[axis]
      const atStart = start[axis] - part[axis]
      const atEnd = end[axis] - part[last + axis]
      const moved =
        part.length === 6 ? (atStart + atEnd) / 2 : index < 4 ? atStart : atEnd
      return Math.round(value + moved)
    })
  }
  const line = flatten(curve)
  let [xMin, yMin, xMax, yMax] = [Infinity, Infinity, -Infinity, -Infinity]
  for (let at = 0; at < line.length; at += 2) {
    xMin = Math.min(xMin, line[at])
    xMax = Math.max(xMax, line[at])
    yMin = Math.min(yMin, line[at + 1])
    yMax = Math.max(yMax, line[at + 1])
  }
  return {
    source,
    from,
    to,
    start: toKey(start[0], start[1]),
    end: toKey(end[0], end[1]),
    curve,
    line,
    count: 1,
    xMin,
    yMin,
    xMax,
    yMax,
    isChecked: false,
  }
}

export const findNearest = (line: number[], x: number, y: number) => {
  let least = Infinity
  let at = 0
  const count = line.length / 2 - 1
  for (let index = 0; index < count; index += 1) {
    const x0 = line[index * 2]
    const y0 = line[index * 2 + 1]
    const dx = line[index * 2 + 2] - x0
    const dy = line[index * 2 + 3] - y0
    const size = dx * dx + dy * dy
    const t =
      size === 0
        ? 0
        : Math.min(1, Math.max(0, ((x - x0) * dx + (y - y0) * dy) / size))
    const gap = (x0 + dx * t - x) ** 2 + (y0 + dy * t - y) ** 2
    if (gap < least) {
      least = gap
      at = (index + t) / count
    }
  }
  return { distance: Math.sqrt(least), at }
}

const areTwins = (left: Edge, right: Edge) => {
  if (left.line.length === 4 && right.line.length === 4) return true
  const isAlong = (line: number[], other: number[]) => {
    for (let at = 2; at < line.length - 2; at += 2) {
      if (findNearest(other, line[at], line[at + 1]).distance > TWIN_DISTANCE) {
        return false
      }
    }
    return true
  }
  return isAlong(left.line, right.line) && isAlong(right.line, left.line)
}

// Two vertices half a unit apart would take turns as the end of an edge, unless
// the second is right on it.
const isAtEnd = ({ curve }: Edge, x: number, y: number) =>
  Math.hypot(curve[0] - x, curve[1] - y) <= NEAR ||
  Math.hypot(curve.at(-2)! - x, curve.at(-1)! - y) <= NEAR

const isDot = ({ start, end, xMin, yMin, xMax, yMax }: Edge) =>
  start === end && xMax - xMin < 1.5 && yMax - yMin < 1.5

// Edges that run together become one, and those that undo each other none.
export const joinTwins = (edges: Edge[]) => {
  const groups = new Map<string, Edge[]>()
  let isJoined = false
  for (const edge of edges) {
    if (isDot(edge)) continue
    const { start, end } = edge
    const key = start < end ? `${start},${end}` : `${end},${start}`
    const group = groups.get(key)
    if (!group) {
      groups.set(key, [edge])
      continue
    }
    const twin = group.find((other) => areTwins(other, edge))
    if (!twin) {
      group.push(edge)
      continue
    }
    isJoined = true
    const isSameWay = start === twin.start && start !== end
    group[group.indexOf(twin)] = {
      ...twin,
      count: twin.count + (isSameWay ? edge.count : -edge.count),
    }
  }
  return {
    edges: [...groups.values()].flat().filter(({ count }) => count !== 0),
    isJoined,
  }
}

const addCut = (cuts: Map<Edge, Cut[]>, edge: Edge, cut: Cut) => {
  const key = toKey(cut.x, cut.y)
  if (key === edge.start || key === edge.end) return
  const list = cuts.get(edge)
  if (!list) {
    cuts.set(edge, [cut])
  } else if (
    !list.some(
      ({ x, y, at }) =>
        x === cut.x && y === cut.y && Math.abs(at - cut.at) < 0.1
    )
  ) {
    list.push(cut)
  }
}

const cutAtEnds = (cuts: Map<Edge, Cut[]>, edge: Edge, other: Edge) => {
  const { curve } = other
  for (const at of [0, curve.length - 2]) {
    const x = curve[at]
    const y = curve[at + 1]
    if (
      x < edge.xMin - NEAR ||
      x > edge.xMax + NEAR ||
      y < edge.yMin - NEAR ||
      y > edge.yMax + NEAR
    ) {
      continue
    }
    const key = toKey(x, y)
    if (key === edge.start || key === edge.end) continue
    const nearest = findNearest(edge.line, x, y)
    const reach = isAtEnd(edge, x, y) ? NEAR / 2 : NEAR
    if (nearest.distance < reach) addCut(cuts, edge, { at: nearest.at, x, y })
  }
}

const toVertex = (x: number, y: number, edges: Edge[]) => {
  let best: [number, number] = [Math.round(x), Math.round(y)]
  let distance = NEAR_END
  for (const { curve } of edges) {
    for (const at of [0, curve.length - 2]) {
      const gap = Math.hypot(curve[at] - x, curve[at + 1] - y)
      if (gap < distance) {
        distance = gap
        best = [curve[at], curve[at + 1]]
      }
    }
  }
  return best
}

const cutAtCrossings = (cuts: Map<Edge, Cut[]>, left: Edge, right: Edge) => {
  const a = left.line
  const b = right.line
  const leftCount = a.length / 2 - 1
  const rightCount = b.length / 2 - 1
  for (let i = 0; i < leftCount; i += 1) {
    const x0 = a[i * 2]
    const y0 = a[i * 2 + 1]
    const x1 = a[i * 2 + 2]
    const y1 = a[i * 2 + 3]
    const xMin = Math.min(x0, x1)
    const xMax = Math.max(x0, x1)
    const yMin = Math.min(y0, y1)
    const yMax = Math.max(y0, y1)
    if (
      xMin > right.xMax ||
      xMax < right.xMin ||
      yMin > right.yMax ||
      yMax < right.yMin
    ) {
      continue
    }
    for (let j = 0; j < rightCount; j += 1) {
      const x2 = b[j * 2]
      const y2 = b[j * 2 + 1]
      const x3 = b[j * 2 + 2]
      const y3 = b[j * 2 + 3]
      if (
        (x2 > xMax && x3 > xMax) ||
        (x2 < xMin && x3 < xMin) ||
        (y2 > yMax && y3 > yMax) ||
        (y2 < yMin && y3 < yMin)
      ) {
        continue
      }
      const cross = (x1 - x0) * (y3 - y2) - (y1 - y0) * (x3 - x2)
      if (cross === 0) continue
      const t = ((x2 - x0) * (y3 - y2) - (y2 - y0) * (x3 - x2)) / cross
      const u = ((x2 - x0) * (y1 - y0) - (y2 - y0) * (x1 - x0)) / cross
      if (t < 0 || t > 1 || u < 0 || u > 1) continue
      const [x, y] = toVertex(mix(x0, x1, t), mix(y0, y1, t), [left, right])
      addCut(cuts, left, { at: (i + t) / leftCount, x, y })
      addCut(cuts, right, { at: (j + u) / rightCount, x, y })
    }
  }
}

const findCuts = (edges: Edge[]) => {
  const cuts = new Map<Edge, Cut[]>()
  const sorted = [...edges].sort((left, right) => left.xMin - right.xMin)
  for (let index = 0; index < sorted.length; index += 1) {
    const edge = sorted[index]
    for (let next = index + 1; next < sorted.length; next += 1) {
      const other = sorted[next]
      if (other.xMin > edge.xMax + NEAR) break
      if (edge.isChecked && other.isChecked) continue
      if (other.yMin > edge.yMax + NEAR || other.yMax < edge.yMin - NEAR) {
        continue
      }
      cutAtEnds(cuts, edge, other)
      cutAtEnds(cuts, other, edge)
      cutAtCrossings(cuts, edge, other)
    }
  }
  for (const edge of edges) edge.isChecked = true
  return cuts
}

const applyCuts = (sources: Source[], edge: Edge, cuts: Cut[]) => {
  const { source, from, to, curve, count } = edge
  const sorted = [...cuts].sort((left, right) => left.at - right.at)
  const pieces: Edge[] = []
  let start: [number, number] = [curve[0], curve[1]]
  let at = from
  const add = (end: [number, number], until: number) => {
    const isEmpty =
      start[0] === end[0] && start[1] === end[1] && until - at < 0.01
    if (!isEmpty) {
      const piece = makeEdge(sources[source], source, at, until, start, end)
      pieces.push({ ...piece, count })
    }
    start = end
    at = until
  }
  for (const cut of sorted) add([cut.x, cut.y], mix(from, to, cut.at))
  add([curve.at(-2)!, curve.at(-1)!], to)
  return pieces
}

const turn = (ax: number, ay: number, bx: number, by: number) =>
  Math.atan2(ax * by - ay * bx, ax * bx + ay * by)

const canCrossItself = (curve: Curve) => {
  if (curve.length < 8) return false
  const [x0, y0, x1, y1, x2, y2, x3, y3] = curve
  const [ax, ay, bx, by] = [x1 - x0, y1 - y0, x2 - x1, y2 - y1]
  return (
    Math.abs(turn(ax, ay, bx, by) + turn(bx, by, x3 - x2, y3 - y2)) > Math.PI
  )
}

export interface Arrangement {
  edges: Edge[]
  // Whether any edges met away from their ends, or ran together.
  isTouched: boolean
}

// Cuts the edges until they only meet at their ends.
export const arrange = (sources: Source[]): Arrangement | null => {
  let edges = sources.flatMap((source, index) => {
    const { curve } = source
    const edge = makeEdge(
      source,
      index,
      0,
      1,
      [curve[0], curve[1]],
      [curve.at(-2)!, curve.at(-1)!]
    )
    if (!canCrossItself(curve)) return [edge]
    const [x, y] = getPart(curve, 0.5, 0.5).map(Math.round)
    return applyCuts(sources, edge, [{ at: 0.5, x, y }])
  })
  let isTouched = false
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const joined = joinTwins(edges)
    edges = joined.edges
    isTouched ||= joined.isJoined
    const cuts = findCuts(edges)
    if (cuts.size === 0) return { edges, isTouched }
    isTouched = true
    edges = edges.flatMap((edge) => {
      const list = cuts.get(edge)
      return list ? applyCuts(sources, edge, list) : [edge]
    })
  }
  return null
}
