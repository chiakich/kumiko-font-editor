import type { PathData } from '@/domain'
import { readOutline } from '@/lib/components/partScaling/outline'
import type { StemWidths } from '@/lib/components/partScaling/stems'
import type { WeightTarget } from '@/lib/components/partWeight/changePartWeight'
import {
  type PartWeight,
  measurePartWeight,
} from '@/lib/components/partWeight/readWeight'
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
  return weight?.has.x && weight.has.y && spacing ? { weight, spacing } : null
}

const MIN_SAMPLE = 4
const NEAREST = 8

// Characters more open or dense than this next to the part tell nothing.
const MAX_SPACING_RATIO = 1.3

// Dense characters are drawn thinner, so only those as dense count.
export const findUsualWeight = (
  sample: WeightSample[],
  spacing: number
): StemWidths | null => {
  const distanceOf = (one: WeightSample) =>
    Math.abs(Math.log(one.spacing / spacing))
  const near = sample
    .filter((one) => distanceOf(one) <= Math.log(MAX_SPACING_RATIO))
    .sort((left, right) => distanceOf(left) - distanceOf(right))
    .slice(0, NEAREST)
  return near.length < MIN_SAMPLE
    ? null
    : averageWeights(near.map(({ weight }) => weight))
}

// Finished characters of a font are mostly this close to each other, and nearly
// all of them less than `clear` apart.
const OFF = { close: 0.1, clear: 0.2 }

// Past this the part or the sample was not read well.
const MAX_CHANGE = 2.5

export type WeightOffer =
  | { kind: 'close' }
  | { kind: 'change'; target: WeightTarget }

export const offerWeight = (
  weight: PartWeight,
  usual: StemWidths
): WeightOffer | null => {
  const axes = (['x', 'y'] as const).filter((axis) => weight.has[axis])
  const ratios = axes.map((axis) => usual[axis] / weight[axis])
  if (
    axes.length === 0 ||
    ratios.some((ratio) => ratio > MAX_CHANGE || ratio < 1 / MAX_CHANGE)
  ) {
    return null
  }
  const isWithin = (share: number) =>
    axes.every(
      (axis, index) =>
        Math.abs(Math.log(ratios[index]!)) <= Math.log(1 + share) ||
        Math.abs(usual[axis] - weight[axis]) <= 1
    )
  if (isWithin(OFF.close)) return { kind: 'close' }
  if (isWithin(OFF.clear)) return null
  return {
    kind: 'change',
    target: Object.fromEntries(
      axes.map((axis) => [axis, Math.round(usual[axis])])
    ),
  }
}
