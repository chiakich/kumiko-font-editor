import type { GlyphData, GlyphLayerData } from '@/domain'

export interface NewGlyph {
  id: string
  name: string
  unicode: string | null
  production?: string | null
}

export const createEmptyMasterLayer = (
  id: string,
  name: string,
  width: number
): GlyphLayerData => ({
  id,
  name,
  type: 'master',
  associatedMasterId: id,
  paths: [],
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { width, lsb: 0, rsb: width },
})

export const createEmptyGlyph = (
  { id, name, unicode, production }: NewGlyph,
  layerId: string,
  width: number
): GlyphData => ({
  id,
  name,
  unicodes: unicode ? [unicode] : [],
  production: production ?? null,
  activeLayerId: layerId,
  layerOrder: [layerId],
  layers: { [layerId]: createEmptyMasterLayer(layerId, layerId, width) },
})
