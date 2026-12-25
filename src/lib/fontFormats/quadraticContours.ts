import type opentype from 'opentype.js'
import {
  getQuadraticControls,
  type Point,
} from '@/lib/fontFormats/cubicToQuadratic'

export interface OutlinePoint extends Point {
  onCurve: boolean
}

// The part of an em that curves may move, as in fontmake.
export const MAX_DISTANCE = 0.001

const round = ({ x, y, onCurve }: OutlinePoint): OutlinePoint => ({
  x: Math.round(x),
  y: Math.round(y),
  onCurve,
})

const isImplied = (points: OutlinePoint[], index: number) => {
  const point = points[index]
  const before = points[(index || points.length) - 1]
  const after = points[(index + 1) % points.length]
  if (!point.onCurve || before.onCurve || after.onCurve) return false
  const [from, to] = [round(before), round(after)]
  return point.x * 2 === from.x + to.x && point.y * 2 === from.y + to.y
}

export const listContours = (
  commands: opentype.PathCommand[],
  distance: number
): OutlinePoint[][] => {
  const contours: OutlinePoint[][] = []
  let points: OutlinePoint[] = []
  for (const command of commands) {
    if (command.type === 'Z') continue
    const end = { x: command.x, y: command.y, onCurve: true }
    if (command.type === 'M') {
      points = [end]
      contours.push(points)
      continue
    }
    if (command.type === 'Q') {
      points.push({ x: command.x1, y: command.y1, onCurve: false })
    } else if (command.type === 'C') {
      getQuadraticControls(
        [
          points[points.length - 1],
          { x: command.x1, y: command.y1 },
          { x: command.x2, y: command.y2 },
          end,
        ],
        distance
      ).forEach((control) => points.push({ ...control, onCurve: false }))
    }
    points.push(end)
  }
  return contours.flatMap((contour) => {
    const [first] = contour
    const last = contour[contour.length - 1]
    const open =
      contour.length > 1 && first.x === last.x && first.y === last.y
        ? contour.slice(0, -1)
        : contour
    const kept = open.filter((_, index) => !isImplied(open, index)).map(round)
    return kept.length > 2 ? [kept] : []
  })
}
