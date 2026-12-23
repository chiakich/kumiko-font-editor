import type { PathStroke } from '@/domain'
import type { Point } from '@/lib/curves/bezier'
import type { Stroke } from '@/lib/strokes/stroke'
import { weightAlong } from '@/lib/strokes/strokeLine'

export const MIN_WEIGHT = 2
export const MAX_WEIGHT = 600

export const clampWeight = (weight: number) =>
  Math.min(MAX_WEIGHT, Math.max(MIN_WEIGHT, Math.round(weight)))

// Changes the weight seen in one direction by changing the two weights that
// make it up, each as far as it has a part in it.
export const changeWeight = (
  weight: PathStroke['weight'],
  { x, y }: Point,
  by: number
): PathStroke['weight'] => {
  const total = x ** 4 + y ** 4
  return {
    x: clampWeight(weight.x + (by * y * y) / total),
    y: clampWeight(weight.y + (by * x * x) / total),
  }
}

export const describeWeight = ({ weight }: Stroke, direction: Point) =>
  String(Math.round(weightAlong(weight, direction)))
