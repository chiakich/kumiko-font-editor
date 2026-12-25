import {
  activeLayer,
  type FontData,
  type GlyphData,
  type PathData,
} from '@/domain'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import { getFontVerticalBox } from '@/lib/components/componentAssembly'
import type { PartSlot } from '@/lib/components/radicalForms'
import { loadProjectGlyphGeometryClosure } from '@/lib/project/projectRepository'
import { useStore } from '@/store'

export interface PartSource {
  glyphId: string
  paths: PathData[]
  // As it stands in the character that it comes from.
  cut: PathData[]
  whole: PathData[]
  slot: PartSlot
  advanceWidth: number
  glyph: GlyphData
}

export const frameOf = (
  fontData: Pick<FontData, 'unitsPerEm' | 'lineMetricsHorizontalLayout'>,
  advanceWidth: number
) => ({
  advanceWidth: advanceWidth || (fontData.unitsPerEm ?? 1000),
  verticalBox: getFontVerticalBox(fontData),
})

export const loadGlyphs = async (projectId: string, glyphIds: string[]) => {
  const inMemory = useStore.getState().fontData?.glyphs ?? {}
  const missing = glyphIds.filter(
    (id) => inMemory[id] && !isGlyphGeometryLoaded(inMemory[id])
  )
  const loaded = new Map(
    (missing.length > 0
      ? await loadProjectGlyphGeometryClosure(projectId, missing)
      : []
    ).map((glyph) => [glyph.id, glyph])
  )
  return glyphIds.map((id) => loaded.get(id) ?? inMemory[id])
}

// With several masters, another master's outline would have the wrong weight.
export const donorLayerOf = (
  glyph: GlyphData | undefined,
  layerId: string,
  fontData: FontData
) => {
  if (!glyph || !isGlyphGeometryLoaded(glyph)) {
    return null
  }
  const isMultiMaster = Object.keys(fontData.sources ?? {}).length > 1
  return glyph.layers?.[layerId] ?? (isMultiMaster ? null : activeLayer(glyph))
}

// Ready to be moved and resized into place.
export const selectPaths = (glyphId: string, pathIds: string[]) => {
  const { fontData, setSelectedNodeIds } = useStore.getState()
  const glyph = fontData?.glyphs[glyphId]
  setSelectedNodeIds(
    (glyph ? activeLayer(glyph).paths : [])
      .filter((path) => pathIds.includes(path.id))
      .flatMap((path) => path.nodes.map((node) => `${path.id}:${node.id}`))
  )
}
