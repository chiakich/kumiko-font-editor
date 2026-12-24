import type { PathData } from '@/domain'
import { readOutline } from '@/lib/components/partScaling/outline'
import type { StemWidths } from '@/lib/components/partScaling/stems'
import {
  type PartWeight,
  type WeightTarget,
  measurePartWeight,
} from '@/lib/components/partWeight/changePartWeight'
import { averageWeights } from '@/lib/strokes/strokeDefaults'

export interface WeightSample {
  weight: StemWidths
  spacing: number
}

// How far strokes are apart, whatever their weight. A character that is only
// half done has the same as when it is finished.
export const measureSpacing = (paths: PathData[]): number | null => {
  const { edges, bounds } = readOutline(paths.filter(({ closed }) => closed))
  const area = (bounds.xMax - bounds.xMin) * (bounds.yMax - bounds.yMin)
  let [across, along] = [0, 0]
  for (const { from, to } of edges) {
    across += Math.abs(to.x - from.x)
    along += Math.abs(to.y - from.y)
  }
  return area > 0 ? (2 * area) / Math.sqrt(across * along) : null
}

export const sampleWeight = (paths: PathData[]): WeightSample | null => {
  const weight = measurePartWeight(paths.filter(({ closed }) => closed))
  const spacing = weight && measureSpacing(paths)
  return weight && spacing ? { weight, spacing } : null
}

const MIN_SAMPLE = 4
const NEAREST = 8

// Dense characters are drawn thinner, so only those as dense count.
export const findUsualWeight = (
  sample: WeightSample[],
  spacing: number
): StemWidths | null => {
  if (sample.length < MIN_SAMPLE) return null
  const distanceOf = (one: WeightSample) => Math.abs(one.spacing - spacing)
  return averageWeights(
    [...sample]
      .sort((left, right) => distanceOf(left) - distanceOf(right))
      .slice(0, NEAREST)
      .map(({ weight }) => weight)
  )
}

// Finished characters of a font differ by about this much.
const CLOSE = 0.05

// Live strokes start with a fitting weight, so only a clear miss is told of.
export const CLOSE_STROKES = 0.15

// Past this the part or the sample was not read well.
const MAX_CHANGE = 2.5

export type WeightOffer =
  | { kind: 'close' }
  | { kind: 'change'; target: WeightTarget }

export const offerWeight = (
  weight: PartWeight,
  usual: StemWidths,
  close = CLOSE
): WeightOffer | null => {
  const axes = (['x', 'y'] as const).filter((axis) => weight.has[axis])
  const ratios = axes.map((axis) => usual[axis] / weight[axis])
  if (
    axes.length === 0 ||
    ratios.some((ratio) => ratio > MAX_CHANGE || ratio < 1 / MAX_CHANGE)
  ) {
    return null
  }
  const isClose = axes.every(
    (axis, index) =>
      Math.abs(ratios[index]! - 1) <= close ||
      Math.abs(usual[axis] - weight[axis]) <= 1
  )
  return isClose
    ? { kind: 'close' }
    : {
        kind: 'change',
        target: Object.fromEntries(
          axes.map((axis) => [axis, Math.round(usual[axis])])
        ),
      }
}
