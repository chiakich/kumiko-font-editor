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

export const usePartDatasets = () => {
  const [datasets, setDatasets] = useState<PartDatasets | null>(null)
  useEffect(() => {
    let cancelled = false
    void Promise.all([
      getGlyphwikiCompositionMap(),
      getGlyphwikiVariantMap().catch(() => new Map<string, string>()),
    ])
      .then(([compositionMap, variantMap]) => {
        if (!cancelled) {
          setDatasets({ compositionMap, variantMap })
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])
  return datasets
}
