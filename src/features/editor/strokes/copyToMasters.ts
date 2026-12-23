import { toaster } from '@/components/ui/toaster'
import { activeLayer, getActiveLayerId, type GlyphData } from '@/domain'
import { listLayerNames } from '@/features/editor/masters/masterMessages'
import { loadLayerWeights } from '@/features/editor/strokes/layerWeights'
import i18n from '@/i18n'
import { isDesignLayer, isMasterLayer } from '@/lib/glyph/masterLayers'
import { compareWeights } from '@/lib/strokes/strokeDefaults'
import { useStore } from '@/store'

export const listOtherMasterLayers = (glyph: GlyphData) =>
  isMasterLayer(activeLayer(glyph))
    ? Object.values(glyph.layers ?? {}).filter(
        (layer) => layer.id !== getActiveLayerId(glyph) && isDesignLayer(layer)
      )
    : []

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
  const others = listOtherMasterLayers(glyph)
  const weights = await loadLayerWeights([activeLayer(glyph), ...others])
  const openId = getActiveLayerId(glyph)
  const ratios = Object.fromEntries(
    others.map(({ id }) => [id, compareWeights(weights[openId], weights[id])])
  )
  tellCopies(
    glyph,
    useStore.getState().copyStrokes(glyph.id, openId, pathIds, ratios)
  )
}
