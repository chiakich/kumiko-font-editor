import { isOffCurveNode, type PathData, type PathNode } from '@/domain'
import { directionOf, roundHandle, type Point } from '@/lib/curves/bezier'
import { measureInk } from '@/lib/curves/inkBox'
import { drawStroke, type OutlineKind } from '@/lib/strokes/reshapeStroke'
import { getStroke } from '@/lib/strokes/stroke'

// Up to half a turn either way, in tenths of a degree.
export const toAngle = (degrees: number) => {
  const tenths = Math.round(degrees * 10) % 3600
  const near =
    tenths > 1800 ? tenths - 3600 : tenths <= -1800 ? tenths + 3600 : tenths
  return near / 10 + 0
}

// Clockwise.
const turnPoint = ({ x, y }: Point, pivot: Point, degrees: number): Point => {
  const quarters = degrees / 90
  const angle = (degrees * Math.PI) / 180
  // Quarter turns fall on whole units only without the error of sin and cos.
  const [sin, cos] = Number.isInteger(quarters)
    ? [Math.round(Math.sin(angle)), Math.round(Math.cos(angle))]
    : [Math.sin(angle), Math.cos(angle)]
  const [dx, dy] = [x - pivot.x, y - pivot.y]
  return {
    x: pivot.x + dx * cos + dy * sin,
    y: pivot.y - dx * sin + dy * cos,
  }
}

const neighbour = ({ nodes, closed }: PathData, index: number) =>
  nodes[index] ?? (closed ? nodes[(index + nodes.length) % nodes.length] : null)

// The smooth point that a cubic handle belongs to.
const findAnchor = (path: PathData, index: number) => {
  const sides = [neighbour(path, index - 1), neighbour(path, index + 1)]
  const points = sides.filter((node) => node && !isOffCurveNode(node))
  const [anchor] = points
  return points.length === 1 &&
    anchor?.kind === 'oncurve' &&
    anchor.smooth === true
    ? anchor
    : null
}

const turnNodes = (path: PathData, pivot: Point, degrees: number): PathNode[] =>
  path.nodes.map((node, index) => {
    const turned = turnPoint(node, pivot, degrees)
    const rounded = { x: Math.round(turned.x), y: Math.round(turned.y) }
    const anchor = isOffCurveNode(node) ? findAnchor(path, index) : null
    if (!anchor) return { ...node, ...rounded }
    const place = turnPoint(anchor, pivot, degrees)
    const direction = directionOf(place, turned)
    const point = { x: Math.round(place.x), y: Math.round(place.y) }
    return {
      ...node,
      ...(direction
        ? roundHandle(
            {
              x: point.x + turned.x - place.x,
              y: point.y + turned.y - place.y,
            },
            [{ point, direction }]
          )
        : point),
    }
  })

const turnPath = (
  path: PathData,
  pivot: Point,
  degrees: number,
  kind: OutlineKind
): PathData | null => {
  const stroke = getStroke(path)
  if (!stroke) return { ...path, nodes: turnNodes(path, pivot, degrees) }
  const line = stroke.line.map((node) => {
    const { x, y } = turnPoint(node, pivot, degrees)
    return { ...node, x: Math.round(x), y: Math.round(y) }
  })
  return drawStroke(path, { ...stroke, line }, kind)
}

const shiftPath = (path: PathData, by: Point): PathData =>
  by.x === 0 && by.y === 0
    ? path
    : {
        ...path,
        nodes: path.nodes.map((node) => ({
          ...node,
          x: node.x + by.x,
          y: node.y + by.y,
        })),
      }

interface PastTurn {
  sources: PathData[]
  pivot: Point
  degrees: number
  results: PathData[]
}

// Turning rounds each point, so another turn starts from the outline before
// the first one.
const MAX_REMEMBERED = 60
let remembered: PastTurn[] = []

// Of a stroke only the centre line counts, as masters share its points.
const placesOf = (path: PathData): Point[] =>
  getStroke(path)?.line ?? path.nodes

const isStrokeAlike = (one: PathData, other: PathData) => {
  const [a, b] = [getStroke(one), getStroke(other)]
  return a && b
    ? a.weight.x === b.weight.x &&
        a.weight.y === b.weight.y &&
        a.cut === b.cut &&
        a.startWeight === b.startWeight &&
        a.endWeight === b.endWeight
    : a === b
}

const isSameKind = (one: PathNode | Point, other: PathNode | Point) =>
  !('kind' in one) ||
  !('kind' in other) ||
  (one.kind === other.kind &&
    (one.kind !== 'oncurve' ||
      other.kind !== 'oncurve' ||
      (one.smooth === other.smooth && one.segmentType === other.segmentType)))

// How far all of them were moved since. Null when anything else was changed.
const readShift = (before: PathData[], now: PathData[]): Point | null => {
  if (before.length !== now.length) return null
  const [from, to] = [placesOf(before[0]!)[0]!, placesOf(now[0]!)[0]!]
  const shift = { x: to.x - from.x, y: to.y - from.y }
  const isSame = now.every((path, index) => {
    const old = before[index]!
    const [olds, places] = [placesOf(old), placesOf(path)]
    return (
      path.id === old.id &&
      path.closed === old.closed &&
      isStrokeAlike(old, path) &&
      olds.length === places.length &&
      places.every(
        (place, at) =>
          isSameKind(place, olds[at]!) &&
          Math.abs(place.x - olds[at]!.x - shift.x) < 0.01 &&
          Math.abs(place.y - olds[at]!.y - shift.y) < 0.01
      )
    )
  })
  return isSame ? shift : null
}

// Names, colours and ids can have changed since.
const asOutlineOf = (
  path: PathData,
  { nodes, stroke }: PathData
): PathData => ({
  ...path,
  ...(stroke ? { stroke } : {}),
  nodes: nodes.map((node, index) => ({
    ...node,
    id: path.nodes[index]?.id ?? node.id,
  })),
})

export interface Turn {
  // Whole units, so that quarter turns are exact.
  pivot: Point
  // How far these contours are turned already.
  degrees: number
  // Null when a stroke has no outline that way.
  to: (degrees: number) => PathData[] | null
  // Call it with what was saved.
  remember: (degrees: number, results: PathData[]) => void
}

export const startTurn = (
  paths: PathData[],
  kind: OutlineKind
): Turn | null => {
  if (paths.every(({ nodes }) => nodes.length < 2)) return null
  let sources = paths
  let pivot: Point | null = null
  let degrees = 0
  for (const past of remembered.toReversed()) {
    const shift = readShift(past.results, paths)
    if (!shift) continue
    sources = past.sources.map((source, index) =>
      asOutlineOf(paths[index]!, shiftPath(source, shift))
    )
    pivot = { x: past.pivot.x + shift.x, y: past.pivot.y + shift.y }
    degrees = past.degrees
    break
  }
  if (!pivot) {
    const { xMin, yMin, xMax, yMax } = measureInk(paths)
    pivot = {
      x: Math.round((xMin + xMax) / 2),
      y: Math.round((yMin + yMax) / 2),
    }
  }
  const middle = pivot
  return {
    pivot,
    degrees,
    to: (target) => {
      if (target % 360 === 0) return sources
      const turned = sources.map((path) => turnPath(path, middle, target, kind))
      return turned.every((path) => path !== null) ? turned : null
    },
    remember: (target, results) => {
      remembered = [
        ...remembered,
        { sources, pivot: middle, degrees: target, results },
      ].slice(-MAX_REMEMBERED)
    },
  }
}
