import { cross, dot, tracePoints, type Point } from '@/lib/curves/bezier'

// A straight piece of an outline.
export interface InkEdge {
  from: Point
  to: Point
  // Unit vector along the edge.
  along: Point
  length: number
  // How far the outline goes on in about the same direction.
  run: number
}

interface Box {
  middle: Point
  // Half of its width and height.
  reach: Point
}

// A few edges in a row, which most lines miss all together.
interface EdgeGroup extends Box {
  edges: InkEdge[]
}

export interface InkContour extends Box {
  shape: number
  groups: EdgeGroup[]
}

export type Ink = InkContour[]

export interface Shape {
  numContours: number
  contourInfo?: Array<{ isClosed?: boolean }>
  iterContourSegments?(index: number): Iterable<{ points: Point[] }>
}

export interface Chord {
  start: Point
  end: Point
  size: number
  // The edges it ends at.
  startEdge: InkEdge
  endEdge: InkEdge
}

const CURVE_STEPS = 12
const GROUP_SIZE = 12
const EPSILON = 1e-6
// Cosine of the turn that still counts as the same side of a stroke.
const SAME_WAY = Math.cos(Math.PI / 12)
// Parts that touch are one piece of ink, also when rounding left a crack.
const CRACK = 0.5

export const move = (from: Point, along: Point, by: number): Point => ({
  x: from.x + along.x * by,
  y: from.y + along.y * by,
})
export const unit = ({ x, y }: Point): Point => {
  const length = Math.hypot(x, y)
  return { x: x / length, y: y / length }
}

const boxAround = (points: Point[]): Box => {
  let [left, bottom, right, top] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const { x, y } of points) {
    left = Math.min(left, x)
    bottom = Math.min(bottom, y)
    right = Math.max(right, x)
    top = Math.max(top, y)
  }
  return {
    middle: { x: (left + right) / 2, y: (bottom + top) / 2 },
    reach: { x: (right - left) / 2, y: (top - bottom) / 2 },
  }
}

// Null where nothing is filled.
export const readContour = (
  shape: Shape,
  index: number,
  shapeIndex: number
): InkContour | null => {
  if (shape.contourInfo?.[index]?.isClosed === false) return null
  const edges: InkEdge[] = []
  for (const { points } of shape.iterContourSegments?.(index) ?? []) {
    tracePoints(points, CURVE_STEPS).reduce((from, to) => {
      const length = Math.hypot(to.x - from.x, to.y - from.y)
      if (length < EPSILON) return from
      const along = { x: (to.x - from.x) / length, y: (to.y - from.y) / length }
      edges.push({ from, to, along, length, run: length })
      return to
    })
  }
  if (edges.length === 0) return null
  edges.forEach((edge, place) => {
    for (const step of [1, -1]) {
      for (let count = 1; count < edges.length; count += 1) {
        const next = edges.at((place + step * count) % edges.length)!
        if (dot(edge.along, next.along) < SAME_WAY) break
        edge.run += next.length
      }
    }
  })
  const groups: EdgeGroup[] = []
  for (let start = 0; start < edges.length; start += GROUP_SIZE) {
    const group = edges.slice(start, start + GROUP_SIZE)
    const ends = group.flatMap(({ from, to }) => [from, to])
    groups.push({ edges: group, ...boxAround(ends) })
  }
  const box = boxAround(edges.map(({ from }) => from))
  return { shape: shapeIndex, groups, ...box }
}

// Each shape is filled by itself, like the glyph and its components are.
export const readInk = (shapes: Shape[], firstShape = 0): Ink =>
  shapes.flatMap((shape, shapeIndex) =>
    Array.from(
      { length: shape.numContours },
      (_, index) => readContour(shape, index, firstShape + shapeIndex) ?? []
    ).flat()
  )

export const listEdges = (ink: Ink): InkEdge[] =>
  ink.flatMap(({ groups }) => groups.flatMap(({ edges }) => edges))

const isMissed = ({ middle, reach }: Box, base: Point, way: Point) =>
  Math.abs(way.x * (middle.y - base.y) - way.y * (middle.x - base.x)) >
  Math.abs(way.x) * reach.y + Math.abs(way.y) * reach.x + EPSILON

interface Hit {
  at: number
  turn: number
  shape: number
  edge: InkEdge
}

// The pieces of ink on a line, from one end to the other.
export const crossInk = (ink: Ink, base: Point, way: Point): Chord[] => {
  const hits: Hit[] = []
  for (const contour of ink) {
    if (isMissed(contour, base, way)) continue
    for (const group of contour.groups) {
      if (isMissed(group, base, way)) continue
      for (const edge of group.edges) {
        const { from, to, along } = edge
        const x = from.x - base.x
        const y = from.y - base.y
        const near = way.x * y - way.y * x
        const far = way.x * (to.y - base.y) - way.y * (to.x - base.x)
        // A corner on the line belongs to one of its two edges only, so both have
        // to reckon with the same number.
        if (near > 0 === far > 0) continue
        const slope = cross(way, along)
        const at = way.x * x + way.y * y - (near / slope) * dot(way, along)
        // Sorted at once, as they are few.
        let place = hits.length
        while (place > 0 && hits[place - 1]!.at > at) {
          hits[place] = hits[place - 1]!
          place -= 1
        }
        hits[place] = {
          at,
          turn: slope > 0 ? 1 : -1,
          shape: contour.shape,
          edge,
        }
      }
    }
  }
  const windings: number[] = []
  let depth = 0
  let opened: Hit | null = null
  const pieces: Array<{ from: Hit; to: Hit }> = []
  for (const hit of hits) {
    const before = windings[hit.shape] ?? 0
    const after = before + hit.turn
    windings[hit.shape] = after
    const wasInk = depth > 0
    depth += (after === 0 ? 0 : 1) - (before === 0 ? 0 : 1)
    if (!wasInk && depth > 0) {
      opened = hit
    } else if (wasInk && depth === 0 && opened) {
      const last = pieces.at(-1)
      if (last && opened.at - last.to.at < CRACK) last.to = hit
      else pieces.push({ from: opened, to: hit })
    }
  }
  return pieces.map(({ from, to }) => ({
    start: move(base, way, from.at),
    end: move(base, way, to.at),
    size: to.at - from.at,
    startEdge: from.edge,
    endEdge: to.edge,
  }))
}

const countTurns = ({ groups }: InkContour, { x, y }: Point) => {
  let turns = 0
  for (const { edges, middle, reach } of groups) {
    if (Math.abs(y - middle.y) > reach.y + EPSILON) continue
    for (const { from, to, along } of edges) {
      const isBelow = from.y <= y
      if (isBelow === to.y <= y) continue
      if (from.x + ((y - from.y) / along.y) * along.x > x) continue
      turns += isBelow ? 1 : -1
    }
  }
  return turns
}

// The contours that cover a point with ink, each by itself.
export const listContoursAt = (ink: Ink, point: Point): Ink[] => {
  const shapes = new Map<number, number>()
  const turned = ink.map((contour) => {
    const turns = countTurns(contour, point)
    shapes.set(contour.shape, (shapes.get(contour.shape) ?? 0) + turns)
    return { contour, turns }
  })
  return (
    turned
      // A counter turns against the ink around it.
      .filter(
        ({ contour, turns }) => turns * (shapes.get(contour.shape) ?? 0) > 0
      )
      .map(({ contour }) => [contour])
  )
}

// How far along the line of the chord a point of that line lies.
export const placeOn = ({ start, end, size }: Chord, point: Point) =>
  size < EPSILON
    ? 0
    : ((point.x - start.x) * (end.x - start.x) +
        (point.y - start.y) * (end.y - start.y)) /
      size
