import type { PathData, PathNode } from '@/domain'
import {
  deviationBetween,
  distance,
  pointAt,
  splitAt,
  tracePoints,
  turnAt,
  type Curve,
  type Point,
} from '@/lib/curves/bezier'
import { listCurves, readContour } from '@/lib/curves/contour'
import { curve, makePath, off, on, quad } from '@/lib/curves/testOutlines'

const at = (
  place: (x: number, y: number) => PathNode,
  { x, y }: Point
): PathNode => place(Math.round(x), Math.round(y))

export const curvesOf = (path: PathData): Curve[] => {
  const contour = readContour(path)!
  return contour.segments.flatMap((_, index) => listCurves(contour, index))
}

const withoutDoubles = (nodes: PathNode[]) =>
  nodes.filter((node, index) => {
    const next = nodes[(index + 1) % nodes.length]!
    return node.x !== next.x || node.y !== next.y
  })

// Only lines, each at most so long.
export const flatten = (path: PathData, length: number) =>
  makePath(
    withoutDoubles(
      curvesOf(path).flatMap((piece) => {
        const count =
          piece.length === 2
            ? 1
            : Math.ceil(distance(piece[0]!, piece.at(-1)!) / length)
        return Array.from({ length: count }, (_, step) =>
          at(on, pointAt(piece, step / count))
        )
      })
    )
  )

const fromCurves = (curves: Curve[]) =>
  makePath(
    curves.flatMap((piece, index) => {
      const before = curves.at(index - 1)!
      const place =
        before.length === 2 ? on : before.length === 3 ? quad : curve
      return [
        at(place, piece[0]!),
        ...piece.slice(1, -1).map((handle) => at(off, handle)),
      ]
    })
  )

export const split = (path: PathData, count: number) =>
  fromCurves(
    curvesOf(path).flatMap((piece) => {
      const pieces: Curve[] = []
      let rest = piece
      for (let left = count; left > 1; left -= 1) {
        const [first, second] = splitAt(rest, 1 / left)
        pieces.push(first)
        rest = second
      }
      return [...pieces, rest]
    })
  )

// The edge of the ink in a picture of one dot a unit, dot by dot.
export const tracePicture = (path: PathData): PathData => {
  const line = curvesOf(path).flatMap((piece) =>
    Array.from({ length: 24 }, (_, step) => pointAt(piece, step / 24))
  )
  const xs = line.map(({ x }) => x)
  const ys = line.map(({ y }) => y)
  const left = Math.floor(Math.min(...xs)) - 1
  const bottom = Math.floor(Math.min(...ys)) - 1
  const width = Math.ceil(Math.max(...xs)) + 2 - left
  const height = Math.ceil(Math.max(...ys)) + 2 - bottom
  const isInk = (column: number, row: number) => {
    const [x, y] = [left + column + 0.5, bottom + row + 0.5]
    let isInside = false
    line.forEach((from, index) => {
      const to = line[(index + 1) % line.length]!
      if (
        from.y > y !== to.y > y &&
        x < from.x + ((y - from.y) / (to.y - from.y)) * (to.x - from.x)
      ) {
        isInside = !isInside
      }
    })
    return isInside
  }
  const dots = Array.from({ length: height }, (_, row) =>
    Array.from({ length: width }, (_, column) => isInk(column, row))
  )
  const has = (column: number, row: number) => dots[row]?.[column] === true
  const ways = new Map<string, Array<[number, number]>>()
  const add = (column: number, row: number, way: [number, number]) => {
    const key = `${column},${row}`
    ways.set(key, [...(ways.get(key) ?? []), way])
  }
  dots.forEach((cells, row) =>
    cells.forEach((isDot, column) => {
      if (!isDot) return
      if (!has(column, row - 1)) add(column, row, [1, 0])
      if (!has(column + 1, row)) add(column + 1, row, [0, 1])
      if (!has(column, row + 1)) add(column + 1, row + 1, [-1, 0])
      if (!has(column - 1, row)) add(column, row + 1, [0, -1])
    })
  )
  const start = ways.keys().next().value!
  const nodes: PathNode[] = []
  let [column, row] = start.split(',').map(Number) as [number, number]
  do {
    const [x, y] = ways.get(`${column},${row}`)!.pop()!
    nodes.push(at(on, { x: left + column + x / 2, y: bottom + row + y / 2 }))
    column += x
    row += y
  } while (`${column},${row}` !== start)
  return makePath(withoutDoubles(nodes))
}

// The edge of a disc in a grey picture, where it crosses the rows and columns.
export const traceDisc = (radius: number, size: number): PathData => {
  const angles: number[] = []
  for (let place = size / 2 - radius; place < radius; place += size) {
    const angle = Math.acos(place / radius)
    angles.push(angle, -angle, Math.PI / 2 - angle, Math.PI / 2 + angle)
  }
  const points = angles
    .map((angle) => (angle + 2 * Math.PI) % (2 * Math.PI))
    .sort((one, other) => one - other)
    .map((angle) => ({
      x: 300 + radius * Math.cos(angle),
      y: 300 + radius * Math.sin(angle),
    }))
  return makePath(withoutDoubles(points.map((point) => at(on, point))))
}

export const listCorners = (path: PathData): Point[] => {
  const curves = curvesOf(path).filter(
    (piece) => distance(piece[0]!, piece.at(-1)!) > 0
  )
  return curves.flatMap((piece, index) =>
    turnAt(curves.at(index - 1)!, piece) > 25 ? [piece[0]!] : []
  )
}

export const measureGap = (one: PathData, other: PathData) => {
  const [first, second] = [one, other].map((path) => {
    const line = curvesOf(path).flatMap((piece) => tracePoints(piece, 16))
    return path.closed ? [...line, line[0]!] : line
  })
  return deviationBetween(first!, second!)
}

const listJoins = (path: PathData) => {
  const curves = curvesOf(path)
  return curves.map((piece, index) => ({
    place: piece[0]!,
    turn: turnAt(curves.at(index - 1)!, piece),
  }))
}

// How much more the outline turns at a point than it did there.
export const worstNewTurn = (before: PathData, after: PathData) => {
  const old = listJoins(before)
  return Math.max(
    ...listJoins(after).map(
      ({ place, turn }) =>
        turn -
        Math.max(
          0,
          ...old.flatMap((one) =>
            distance(one.place, place) < 1.1 ? [one.turn] : []
          )
        )
    )
  )
}

// A round outline of smooth points, on whole units.
export const drawBlob = (kind: 'quadratic' | 'cubic', seed: number) => {
  let state = seed * 7919
  const random = () =>
    (state = (state * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
  const count = 6 + Math.floor(random() * 9)
  const size = 30 + random() * 250
  const corners = Array.from({ length: count }, (_, index): Point => {
    const angle = (2 * Math.PI * (index + (random() - 0.5) / 2)) / count
    const reach = size * (0.8 + random() * 0.4)
    return {
      x: 400 + reach * Math.cos(angle),
      y: 400 + reach * Math.sin(angle) * 0.8,
    }
  })
  const between = (from: Point, to: Point, share: number) => ({
    x: from.x + (to.x - from.x) * share,
    y: from.y + (to.y - from.y) * share,
  })
  const nodes = corners.flatMap((corner, index): PathNode[] => {
    const next = corners[(index + 1) % count]!
    const middle = {
      ...at(on, between(corner, next, 0.5)),
      segmentType: kind,
      smooth: true,
    } as PathNode
    if (kind === 'quadratic') {
      return [at(off, corner), ...(random() < 0.6 ? [middle] : [])]
    }
    const last = between(corners.at(index - 1)!, corner, 0.5)
    return [
      at(off, between(last, corner, 0.6)),
      at(off, between(middle as Point, corner, 0.6)),
      middle,
    ]
  })
  const first = nodes.findIndex((node) => node.kind === 'oncurve')
  return makePath([...nodes.slice(first), ...nodes.slice(0, first)])
}
