import type { PathData } from '@/domain'
import {
  cross,
  directionOf,
  distance,
  dot,
  subtract,
  turnBetween,
  type Point,
} from '@/lib/curves/bezier'
import { readContour } from '@/lib/curves/contour'
import { readTrail } from '@/lib/curves/simplify/trail'

const REACH = 12
// Outlines that meet at a larger angle cross each other or go apart soon.
const MAX_ANGLE = 20
const SHARP = 25
// Both sides may move, and some white has to be left.
const SHARE = 0.4
const TOUCHING = 1
export const TOUCHING_ROOM = 0.05
// Along the outline: nearer parts are the two sides of one tip.
const SAME_TIP = 8

interface Edge {
  from: Point
  to: Point
  way: Point
  path: number
  at: number
  // Of a whole round; none for an open path.
  round: number
}

interface Tip {
  point: Point
  before: Point
  after: Point
  path: number
}

const middleOf = (from: Point, to: Point): Point => ({
  x: (from.x + to.x) / 2,
  y: (from.y + to.y) / 2,
})

const distanceToEdge = (point: Point, { from, to, way }: Edge) => {
  const gap = subtract(point, from)
  const length = distance(from, to)
  const ahead = Math.min(length, Math.max(0, dot(way, gap)))
  return Math.hypot(gap.x - way.x * ahead, gap.y - way.y * ahead)
}

// Tells how far a part of an outline may move before it comes too near to
// another part, or leaves one that it touches.
export const makeRoomReader = (paths: PathData[], unitsPerEm = 1000) => {
  const reach = (REACH * unitsPerEm) / 1000
  const cells = new Map<string, { edges: Edge[]; tips: Tip[] }>()
  const cellAt = (x: number, y: number) => `${x},${y}`
  const cellOf = (value: number) => Math.floor(value / reach)
  const open = (x: number, y: number) => {
    const key = cellAt(x, y)
    const cell = cells.get(key) ?? { edges: [], tips: [] }
    cells.set(key, cell)
    return cell
  }
  paths.forEach((path, index) => {
    const contour = readContour(path)
    if (!contour?.segments.length) return
    const { steps } = readTrail(contour)
    const points = steps.flatMap(({ curve, inner }) => [curve[0]!, ...inner])
    points.push(steps.at(-1)!.curve.at(-1)!)
    const line = points.filter(
      (point, at) => at === 0 || distance(points[at - 1]!, point) > 0
    )
    let total = 0
    const edges = line.slice(1).map((to, at): Edge => {
      const from = line[at]!
      const edge = {
        from,
        to,
        way: directionOf(from, to)!,
        path: index,
        at: total,
        round: 0,
      }
      total += distance(from, to)
      return edge
    })
    edges.forEach((edge, at) => {
      edge.round = path.closed ? total : 0
      const { from, to } = edge
      for (
        let x = cellOf(Math.min(from.x, to.x));
        x <= cellOf(Math.max(from.x, to.x));
        x += 1
      ) {
        for (
          let y = cellOf(Math.min(from.y, to.y));
          y <= cellOf(Math.max(from.y, to.y));
          y += 1
        ) {
          open(x, y).edges.push(edge)
        }
      }
      const before = edges[at - 1] ?? (path.closed ? edges.at(-1)! : null)
      if (before && turnBetween(before.way, edge.way) > SHARP) {
        open(cellOf(from.x), cellOf(from.y)).tips.push({
          point: from,
          before: before.from,
          after: to,
          path: index,
        })
      }
    })
  })

  return (path: number, points: Point[]) => {
    let room = Infinity
    const take = (gap: number) => {
      room = Math.min(room, gap < TOUCHING ? TOUCHING_ROOM : gap * SHARE)
    }
    for (let index = 1; index < points.length; index += 1) {
      const [from, to] = [points[index - 1]!, points[index]!]
      const way = directionOf(from, to)
      if (!way) continue
      const here = middleOf(from, to)
      const own: Edge = { from, to, way, path, at: 0, round: 0 }
      const [column, row] = [cellOf(here.x), cellOf(here.y)]
      let ownAt: number | null = null
      const near: Array<{ edge: Edge; gap: number }> = []
      for (let x = column - 1; x <= column + 1; x += 1) {
        for (let y = row - 1; y <= row + 1; y += 1) {
          const cell = cells.get(cellAt(x, y))
          if (!cell) continue
          for (const edge of cell.edges) {
            const gap = distanceToEdge(here, edge)
            if (gap > reach) continue
            if (edge.path === path && gap < 0.01) ownAt ??= edge.at
            if (Math.abs(cross(way, edge.way)) * 90 < MAX_ANGLE * 1.6) {
              near.push({ edge, gap })
            }
          }
          for (const tip of cell.tips) {
            if (tip.path === path) continue
            const gap = distanceToEdge(tip.point, own)
            if (gap > reach / 2) continue
            const sideOf = (point: Point) =>
              Math.sign(cross(way, subtract(point, from)))
            // Otherwise it goes through.
            if (sideOf(tip.before) === sideOf(tip.after)) take(gap)
          }
        }
      }
      for (const { edge, gap } of near) {
        if (edge.path === path) {
          if (ownAt === null) continue
          const along = Math.abs(edge.at - ownAt)
          const nearest = edge.round
            ? Math.min(along, edge.round - along)
            : along
          if (nearest < reach * SAME_TIP) continue
        }
        take(gap)
      }
    }
    return room
  }
}
