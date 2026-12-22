import type { GlyphLayerData } from '@/domain'

export const isLayerOfMaster = (
  layer: Pick<GlyphLayerData, 'id' | 'associatedMasterId'>,
  masterId: string
) => layer.id === masterId || layer.associatedMasterId === masterId

export const isMasterLayer = ({ type }: Pick<GlyphLayerData, 'type'>) =>
  (type ?? 'master') === 'master'
