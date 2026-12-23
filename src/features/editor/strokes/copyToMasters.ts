import { toaster } from '@/components/ui/toaster'
import {
  activeLayer,
  getActiveLayerId,
  type FontData,
  type GlyphData,
  type GlyphLayerData,
} from '@/domain'
import { listLayerNames } from '@/features/editor/masters/masterMessages'
import {
  keyOfMaster,
  loadFontWeights,
} from '@/features/editor/strokes/fontWeight'
import { toDesignAxes } from '@/font/designspaceLocation'
import i18n from '@/i18n'
import { isDesignLayer, isMasterLayer } from '@/lib/glyph/masterLayers'
import type { StrokeWeight } from '@/lib/strokes/strokeDefaults'
import { useStore } from '@/store'

export const listOtherMasterLayers = (glyph: GlyphData) =>
  isMasterLayer(activeLayer(glyph))
    ? Object.values(glyph.layers ?? {}).filter(
        (layer) => layer.id !== getActiveLayerId(glyph) && isDesignLayer(layer)
      )
    : []

const NO_CHANGE: StrokeWeight = { x: 1, y: 1 }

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

const tellCopies = (
  glyph: GlyphData,
  { changed, blocked }: { changed: string[]; blocked: string[] }
) => {
  const nameLayers = (ids: string[]) => listLayerNames(i18n.t, glyph, ids)
  const note =
    blocked.length > 0
      ? i18n.t('editor.strokeNotPut', { masters: nameLayers(blocked) })
      : undefined
  if (changed.length === 0 && !note) return
  toaster.create({
    title:
      changed.length > 0
        ? i18n.t('editor.strokePut', { masters: nameLayers(changed) })
        : note,
    description: changed.length > 0 ? note : undefined,
    type: note ? 'warning' : 'success',
    duration: note ? 7000 : 4000,
  })
}

// Thicker in a bold master and thinner in a light one, as its characters are.
export const copyToMasters = async (glyph: GlyphData, pathIds: string[]) => {
  const weights = await loadFontWeights()
  const { fontData, copyStrokes } = useStore.getState()
  const weigh = ({ braceLocation, associatedMasterId }: GlyphLayerData) =>
    braceLocation
      ? weighBetween(fontData ?? {}, braceLocation, weights)
      : weights[keyOfMaster(associatedMasterId ?? null)]
  const own = weigh(activeLayer(glyph))
  const ratios = Object.fromEntries(
    listOtherMasterLayers(glyph).map((layer) => {
      const other = weigh(layer)
      return [
        layer.id,
        own && other ? { x: other.x / own.x, y: other.y / own.y } : NO_CHANGE,
      ]
    })
  )
  tellCopies(
    glyph,
    copyStrokes(glyph.id, getActiveLayerId(glyph), pathIds, ratios)
  )
}
