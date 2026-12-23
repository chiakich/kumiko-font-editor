import type { Point } from '@/lib/curves/bezier'

type Line = { x1: number; y1: number; x2: number; y2: number }

// Lines a point up with others that are nearly beside or above it.
export const alignPoint = (
  point: Point,
  others: Point[],
  reach: number
): { point: Point; guides: Line[] } => {
  const nearest = (axis: 'x' | 'y') =>
    others
      .filter((other) => Math.abs(other[axis] - point[axis]) <= reach)
      .sort(
        (a, b) =>
          Math.abs(a[axis] - point[axis]) - Math.abs(b[axis] - point[axis])
      )[0]
  const besideX = nearest('x')
  const besideY = nearest('y')
  const aligned = { x: besideX?.x ?? point.x, y: besideY?.y ?? point.y }
  return {
    point: aligned,
    guides: [besideX, besideY].flatMap((other) =>
      other ? [{ x1: other.x, y1: other.y, x2: aligned.x, y2: aligned.y }] : []
    ),
  }
}

export const lockToAxis = (point: Point, from: Point): Point =>
  Math.abs(point.x - from.x) >= Math.abs(point.y - from.y)
    ? { x: point.x, y: from.y }
    : { x: from.x, y: point.y }
