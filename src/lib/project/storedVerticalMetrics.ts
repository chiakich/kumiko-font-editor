import {
  readGlyphsOriginLine,
  readGlyphsVerticalMetrics,
} from '@/lib/fontFormats/glyphsVerticalMetrics'
import type {
  KumikoGlyphLayerRecord,
  KumikoGlyphRecord,
  KumikoProjectRecord,
} from '@/lib/project/kumikoProjectTypes'

const getUnread = ({ verticalMetrics, sourceData }: KumikoGlyphLayerRecord) => {
  const fields = sourceData?.glyphs?.fields
  return !verticalMetrics &&
    (fields?.vertOrigin ?? fields?.vertWidth) !== undefined
    ? fields
    : undefined
}

// Older versions kept the vertical metrics of Glyphs files, but did not read them.
export const readStoredVerticalMetrics = async (
  records: KumikoGlyphRecord[],
  loadProject: () => Promise<KumikoProjectRecord | undefined>
): Promise<KumikoGlyphRecord[]> => {
  if (!records.some(({ layers }) => Object.values(layers).some(getUnread))) {
    return records
  }
  const source = (await loadProject())?.sourceData?.glyphs
  const originLineOf = (masterId: string) =>
    readGlyphsOriginLine(
      source?.fontMasterFields?.[masterId],
      source?.documentFields?.metrics
    )
  return records.map((record) => ({
    ...record,
    layers: Object.fromEntries(
      Object.entries(record.layers).map(([id, layer]) => {
        const fields = getUnread(layer)
        return [
          id,
          fields
            ? {
                ...layer,
                ...readGlyphsVerticalMetrics(
                  fields,
                  originLineOf(layer.associatedMasterId ?? layer.id)
                ),
              }
            : layer,
        ]
      })
    ),
  }))
}
