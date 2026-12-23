import type { GlyphLayerData } from '@/domain'

export const isLayerOfMaster = (
  layer: Pick<GlyphLayerData, 'id' | 'associatedMasterId'>,
  masterId: string
) => layer.id === masterId || layer.associatedMasterId === masterId

// Of a master or between masters, so that it has to fit the others.
export const isDesignLayer = ({ type }: Pick<GlyphLayerData, 'type'>) =>
  type !== 'backup'

export const isMasterLayer = ({ type }: Pick<GlyphLayerData, 'type'>) =>
  (type ?? 'master') === 'master'
