import { useMemo } from 'react'
import { getGlyphLayer, type GlyphData } from '@/domain'
import { listMastersTogether } from '@/font/fittingLayers'
import { planMasterRepair } from '@/lib/masters/repairMasters'
import { useStore } from '@/store'

export const useMasterRepair = (glyph: GlyphData | null) => {
  const axes = useStore((state) => state.fontData?.axes)
  const sources = useStore((state) => state.fontData?.sources)
  return useMemo(() => {
    const layer = getGlyphLayer(glyph ?? undefined, null)
    return glyph && layer
      ? planMasterRepair(listMastersTogether({ axes, sources }, glyph, layer))
      : null
  }, [axes, glyph, sources])
}
