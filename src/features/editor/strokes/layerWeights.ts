import type { FontData, GlyphLayerData } from '@/domain'
import {
  keyOfMaster,
  loadFontWeights,
} from '@/features/editor/strokes/fontWeight'
import { toDesignAxes } from '@/font/designspaceLocation'
import type { StrokeWeight } from '@/lib/strokes/strokeDefaults'
import { useStore } from '@/store'

// A layer between masters lies nearer to the weight of the nearer one.
const weighBetween = (
  { axes, sources }: Pick<FontData, 'axes' | 'sources'>,
  location: Record<string, number>,
  weights: Record<string, StrokeWeight>
): StrokeWeight | null => {
  const near = Object.values(sources ?? {}).flatMap(
    ({ id, location: there }) => {
      const weight = weights[keyOfMaster(id)]
      if (!weight) return []
      const steps = toDesignAxes(axes?.axes ?? []).map((axis) => {
        const { name, minValue = 0, maxValue = 0, defaultValue = 0 } = axis
        const gap =
          (location[name] ?? defaultValue) - (there[name] ?? defaultValue)
        return gap / (maxValue - minValue || 1)
      })
      return [{ weight, share: 1 / (Math.hypot(...steps) + 1e-6) }]
    }
  )
  const total = near.reduce((sum, { share }) => sum + share, 0)
  const average = (axis: 'x' | 'y') =>
    near.reduce((sum, { weight, share }) => sum + weight[axis] * share, 0) /
    total
  return total > 0 ? { x: average('x'), y: average('y') } : null
}

// How heavy the characters of the master of each layer are.
export const loadLayerWeights = async (
  layers: GlyphLayerData[]
): Promise<Record<string, StrokeWeight>> => {
  const weights = await loadFontWeights()
  const fontData = useStore.getState().fontData ?? {}
  return Object.fromEntries(
    layers.flatMap(({ id, braceLocation, associatedMasterId }) => {
      const weight = braceLocation
        ? weighBetween(fontData, braceLocation, weights)
        : weights[keyOfMaster(associatedMasterId ?? null)]
      return weight ? [[id, weight]] : []
    })
  )
}
