import { cross, dot, tracePoints, type Point } from '@/lib/curves/bezier'

// A straight piece of an outline.
export interface InkEdge {
  from: Point
  to: Point
  // Unit vector along the edge.
  along: Point
  length: number
  shape: number
  contour: number
  // How far the outline goes on in about the same direction.
  run: number
}

export type Ink = InkEdge[]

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

const readContour = (
  segments: Iterable<{ points: Point[] }>,
  shape: number,
  contour: number
): InkEdge[] => {
  const edges: InkEdge[] = []
  for (const { points } of segments) {
    tracePoints(points, CURVE_STEPS).reduce((from, to) => {
      const length = Math.hypot(to.x - from.x, to.y - from.y)
      if (length < EPSILON) return from
      const along = { x: (to.x - from.x) / length, y: (to.y - from.y) / length }
      edges.push({ from, to, along, length, shape, contour, run: length })
      return to
    })
  }
  edges.forEach((edge, index) => {
    for (const step of [1, -1]) {
      for (let count = 1; count < edges.length; count += 1) {
        const next = edges.at((index + step * count) % edges.length)!
        if (dot(edge.along, next.along) < SAME_WAY) break
        edge.run += next.length
      }
    }
  })
  return edges
}

// Each shape is filled by itself, like the glyph and its components are.
export const readInk = (shapes: Shape[]): Ink =>
  shapes.flatMap((shape, shapeIndex) =>
    Array.from({ length: shape.numContours }, (_, index) =>
      shape.contourInfo?.[index]?.isClosed === false
        ? []
        : readContour(
            shape.iterContourSegments?.(index) ?? [],
            shapeIndex,
            index
          )
    ).flat()
  )

// The pieces of ink on a line, from one end to the other.
export const crossInk = (ink: Ink, base: Point, way: Point): Chord[] => {
  const hits: Array<{ at: number; turn: number; edge: InkEdge }> = []
  for (const edge of ink) {
    const { from, to, along } = edge
    const x = from.x - base.x
    const y = from.y - base.y
    const near = way.x * y - way.y * x
    const far = way.x * (to.y - base.y) - way.y * (to.x - base.x)
    // A corner on the line belongs to one of its two edges only, so both have to
    // reckon with the same number.
    if (near > 0 === far > 0) continue
    const slope = cross(way, along)
    hits.push({
      at: way.x * x + way.y * y - (near / slope) * dot(way, along),
      turn: slope > 0 ? 1 : -1,
      edge,
    })
  }
  hits.sort((a, b) => a.at - b.at)
  const windings = new Map<number, number>()
  let depth = 0
  let opened: (typeof hits)[number] | null = null
  const pieces: Array<{
    from: (typeof hits)[number]
    to: (typeof hits)[number]
  }> = []
  for (const hit of hits) {
    const before = windings.get(hit.edge.shape) ?? 0
    const after = before + hit.turn
    windings.set(hit.edge.shape, after)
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

// The contours that cover a point with ink, each by itself.
export const listContoursAt = (ink: Ink, { x, y }: Point): Ink[] => {
  const contours = new Map<string, { edges: Ink; turns: number }>()
  const shapes = new Map<number, number>()
  for (const edge of ink) {
    const { from, to, along, shape } = edge
    const key = `${shape}/${edge.contour}`
    const contour = contours.get(key) ?? { edges: [], turns: 0 }
    contours.set(key, contour)
    contour.edges.push(edge)
    const isBelow = from.y <= y
    if (isBelow === to.y <= y) continue
    if (from.x + ((y - from.y) / along.y) * along.x > x) continue
    const turn = isBelow ? 1 : -1
    contour.turns += turn
    shapes.set(shape, (shapes.get(shape) ?? 0) + turn)
  }
  return [...contours.values()]
    .filter(
      // A counter turns against the ink around it.
      ({ edges, turns }) => turns * (shapes.get(edges[0]!.shape) ?? 0) > 0
    )
    .map(({ edges }) => edges)
}

// How far along the line of the chord a point of that line lies.
export const placeOn = ({ start, end, size }: Chord, point: Point) =>
  size < EPSILON
    ? 0
    : ((point.x - start.x) * (end.x - start.x) +
        (point.y - start.y) * (end.y - start.y)) /
      size
