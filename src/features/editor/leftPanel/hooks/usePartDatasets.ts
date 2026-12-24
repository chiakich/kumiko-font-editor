import { useEffect, useState } from 'react'
import {
  getGlyphwikiCompositionMap,
  type GlyphwikiPartPlacement,
} from '@/lib/glyph/glyphwikiComposition'
import { getGlyphwikiVariantMap } from '@/lib/glyph/glyphwikiVariants'

export interface PartDatasets {
  compositionMap: Map<string, GlyphwikiPartPlacement[]>
  variantMap: Map<string, string>
}

let loaded: PartDatasets | null = null

export const usePartDatasets = () => {
  const [datasets, setDatasets] = useState(loaded)
  useEffect(() => {
    if (datasets) return
    let cancelled = false
    void Promise.all([
      getGlyphwikiCompositionMap(),
      getGlyphwikiVariantMap().catch(() => null),
    ])
      .then(([compositionMap, variantMap]) => {
        const next = { compositionMap, variantMap: variantMap ?? new Map() }
        if (variantMap) loaded = next
        if (!cancelled) setDatasets(next)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [datasets])
  return datasets
}
