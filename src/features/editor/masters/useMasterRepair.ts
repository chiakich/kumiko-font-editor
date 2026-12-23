import { useMemo } from 'react'
import { haveCompatiblePaths } from '@/font/glyphCompatibility'
import { getGlyphLayer, type GlyphData } from '@/domain'
import { listMastersTogether } from '@/font/fittingLayers'
import { doPathsMatch, planMasterRepair } from '@/lib/masters/repairMasters'
import { useStore } from '@/store'

export const useMasterRepair = (glyph: GlyphData | null) => {
  const axes = useStore((state) => state.fontData?.axes)
  const sources = useStore((state) => state.fontData?.sources)
  return useMemo(() => {
    const layer = getGlyphLayer(glyph ?? undefined, null)
    if (!glyph || !layer) return { repair: null, unmatchedIds: [] }
    const masters = listMastersTogether({ axes, sources }, glyph, layer)
    return {
      repair: planMasterRepair(masters),
      // They interpolate, but edits do not follow there.
      unmatchedIds: masters
        .filter(
          (other) =>
            other.id !== layer.id &&
            haveCompatiblePaths(layer, other) &&
            !doPathsMatch(layer.paths, other.paths)
        )
        .map(({ id }) => id),
    }
  }, [axes, glyph, sources])
}
