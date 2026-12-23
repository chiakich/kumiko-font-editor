import { emboldenAlike } from '@/lib/strokes/emboldenPaths'
import { pickOutlineKind } from '@/lib/strokes/reshapeStroke'
import type { FontSource, GlyphLayerData } from '@/domain'
import { copyVerticalMetrics } from '@/lib/fontFormats/verticalMetrics'

const masterLayerBase = (source: FontSource) => ({
  id: source.id,
  name: source.name,
  type: 'master' as const,
  associatedMasterId: source.id,
})

// An empty master layer: no outline, keeping the base master's advance width so
// spacing stays sensible until the glyph is drawn.
export const buildEmptyMasterLayer = (
  source: FontSource,
  base?: GlyphLayerData
): GlyphLayerData => ({
  ...masterLayerBase(source),
  paths: [],
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: base ? { ...base.metrics } : { lsb: 0, rsb: 0, width: 0 },
  ...copyVerticalMetrics(base),
})

// A copy of a base master's layer with the outline offset by `distance` font
// units (positive emboldens). Node ids stay stable and the new master remains
// interpolation-compatible with the base.
export const buildCopiedMasterLayer = (
  source: FontSource,
  base: GlyphLayerData,
  distance: number
): GlyphLayerData => {
  const paths = emboldenAlike(
    structuredClone(base.paths),
    distance,
    pickOutlineKind(base.paths)
  )
  return {
    ...masterLayerBase(source),
    paths,
    componentRefs: structuredClone(base.componentRefs ?? []),
    anchors: structuredClone(base.anchors ?? []),
    guidelines: [],
    metrics: { ...base.metrics },
    ...copyVerticalMetrics(base),
  }
}
