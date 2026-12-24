import type { PathData } from '@/domain'
import { findTurns, pointAt, type Point } from '@/lib/curves/bezier'
import { listCurves, readContour } from '@/lib/curves/contour'

export interface InkBox {
  xMin: number
  yMin: number
  xMax: number
  yMax: number
}

export const measurePoints = (points: Point[]): InkBox => {
  const box = {
    xMin: Infinity,
    yMin: Infinity,
    xMax: -Infinity,
    yMax: -Infinity,
  }
  for (const { x, y } of points) {
    box.xMin = Math.min(box.xMin, x)
    box.yMin = Math.min(box.yMin, y)
    box.xMax = Math.max(box.xMax, x)
    box.yMax = Math.max(box.yMax, y)
  }
  return box
}

const listOuterPoints = (path: PathData): Point[] => {
  const contour = readContour(path)
  return contour
    ? [
        ...contour.knots,
        ...contour.segments.flatMap((_, index) =>
          listCurves(contour, index).flatMap((curve) => [
            curve.at(-1)!,
            ...(['x', 'y'] as const).flatMap((axis) =>
              findTurns(curve, axis).map((t) => pointAt(curve, t))
            ),
          ])
        ),
      ]
    : path.nodes
}

// Of the curve, as handles may lie outside of it.
export const measureInk = (paths: PathData[]): InkBox =>
  measurePoints(paths.flatMap(listOuterPoints))
