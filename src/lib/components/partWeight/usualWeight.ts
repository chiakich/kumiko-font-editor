import type { PathData } from '@/domain'
import { readOutline } from '@/lib/components/partScaling/outline'
import type { StemWidths } from '@/lib/components/partScaling/stems'
import type { WeightTarget } from '@/lib/components/partWeight/changePartWeight'
import { listShapes } from '@/lib/components/partWeight/holes'
import {
  type PartWeight,
  measurePartWeight,
} from '@/lib/components/partWeight/readWeight'
import { averageWeights } from '@/lib/strokes/strokeDefaults'

export interface WeightSample {
  weight: StemWidths
  spacing: number
  // The weights of its shapes, each on its own, or of all strokes as one.
  parts: StemWidths[]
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
  const closed = paths.filter((path) => path.closed)
  const weight = measurePartWeight(closed)
  const spacing = weight && measureSpacing(closed)
  if (!spacing || !weight.has.x || !weight.has.y) return null
  const parts = listShapes(closed).flatMap((shape) => {
    const part = measurePartWeight(shape)
    return part?.has.x && part.has.y ? [part] : []
  })
  return { weight, spacing, parts: parts.length > 0 ? parts : [weight] }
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

// How far a weight is off, as a logarithm. A part that is too light or heavy is
// off the same way in both directions, but one that was drawn to stand where it
// stands mostly in one of them.
const measureOffset = (weight: StemWidths, usual: StemWidths) => {
  const [x, y] = [usual.x / weight.x, usual.y / weight.y].map(Math.log)
  return x! * y! > 0 ? Math.min(Math.abs(x!), Math.abs(y!)) : 0
}

// Fewer finished parts than this do not tell how much they differ.
const MIN_CHECKED = 4
const MOST = 0.95

// How far off nearly all finished parts of the font are.
export const measureSpread = (sample: WeightSample[]): number | null => {
  const offsets = sample
    .flatMap(({ parts, spacing }, index) => {
      const usual = findUsualWeight(sample.toSpliced(index, 1), spacing)
      return usual ? parts.map((part) => measureOffset(part, usual)) : []
    })
    .sort((left, right) => left - right)
  return offsets.length < MIN_CHECKED
    ? null
    : offsets[Math.floor((offsets.length - 1) * MOST)]!
}

// Weights this close look the same.
const CLOSE = Math.log(1.1)

// The least that a part has to be off, next to the font and next to the few
// other strokes of its character.
const CLEAR = { font: Math.log(1.2), character: Math.log(1.25) }

// Past this the part or the sample was not read well.
const MAX_CHANGE = Math.log(2.5)

export type WeightOffer =
  | { kind: 'close' }
  | { kind: 'change'; target: WeightTarget }

// Nothing where the weight could just as well be meant as it is.
export const offerWeight = (
  weight: PartWeight,
  usual: StemWidths,
  from: keyof typeof CLEAR,
  spread = 0
): WeightOffer | null => {
  // How thick a stroke on its own is depends on where it stands.
  if (!weight.has.x || !weight.has.y) return null
  const isWithin = (most: number) =>
    (['x', 'y'] as const).every(
      (axis) =>
        Math.abs(Math.log(usual[axis] / weight[axis])) <= most ||
        Math.abs(usual[axis] - weight[axis]) <= 1
    )
  if (isWithin(CLOSE)) return { kind: 'close' }
  const isClear = measureOffset(weight, usual) > Math.max(CLEAR[from], spread)
  return isClear && isWithin(MAX_CHANGE)
    ? {
        kind: 'change',
        target: { x: Math.round(usual.x), y: Math.round(usual.y) },
      }
    : null
}
