import {
  buildBoundsResolver,
  glyphRecordToLayerContent,
  isUfoBackgroundLayer,
} from '@/lib/fontFormats/ufoFormat'
import type { UfoLayerRecord } from '@/lib/fontFormats/ufoTypes'
import {
  getUfoSource,
  resolvePulledLayerId,
  type KumikoProjectUfoSource,
} from '@/lib/github/sync/ufoExportSources'
import { toUfoGlyphRecord } from '@/lib/github/sync/ufoGlyphRecords'
import {
  findKumikoGlyphRecordsByComponentRef,
  loadKumikoGlyphRecords,
  makeKumikoGlyphKey,
} from '@/lib/project/kumikoProjectPersistence'
import type {
  KumikoGlyphRecord,
  KumikoProjectRecord,
} from '@/lib/project/kumikoProjectTypes'

const LOOKUP_BATCH_SIZE = 256

// A composite's side bearings come from the outlines it refers to, so it can be
// out of date without its own file changing. Updates `records` in place, adding
// the composites that are not in it yet.
export const refreshCompositeMetrics = async (input: {
  project: KumikoProjectRecord
  ufoSources: readonly KumikoProjectUfoSource[]
  records: Map<string, KumikoGlyphRecord>
  deletedIds: ReadonlySet<string>
  updatedAt: number
}) => {
  const { project, records, deletedIds } = input
  const { projectId } = project
  const pool = new Map(records)
  const composites = new Set<string>()
  for (const glyph of records.values()) {
    if (glyph.componentGlyphIds.length > 0) {
      composites.add(glyph.glyphId)
    }
  }
  // Grows while it is walked, which covers composites of composites.
  const changed = [...new Set([...records.keys(), ...deletedIds])]
  for (let start = 0; start < changed.length; ) {
    const batch = changed.slice(start, start + LOOKUP_BATCH_SIZE)
    start += batch.length
    const found = await Promise.all(
      batch.map((glyphId) =>
        findKumikoGlyphRecordsByComponentRef(projectId, glyphId)
      )
    )
    for (const glyph of found.flat()) {
      if (!deletedIds.has(glyph.glyphId) && !pool.has(glyph.glyphId)) {
        pool.set(glyph.glyphId, glyph)
        composites.add(glyph.glyphId)
        changed.push(glyph.glyphId)
      }
    }
  }
  if (composites.size === 0) {
    return
  }
  for (let wanted = [...composites]; wanted.length > 0; ) {
    const missing = new Set(
      wanted
        .flatMap((glyphId) => pool.get(glyphId)?.componentGlyphIds ?? [])
        .filter((glyphId) => !pool.has(glyphId) && !deletedIds.has(glyphId))
    )
    const loaded = await loadKumikoGlyphRecords(
      [...missing].map((glyphId) => makeKumikoGlyphKey(projectId, glyphId))
    )
    loaded.forEach((glyph) => pool.set(glyph.glyphId, glyph))
    wanted = loaded.map((glyph) => glyph.glyphId)
  }

  for (const source of input.ufoSources) {
    const { defaultLayer } = getUfoSource(project, source.ufoId, source)
    const layerIdOf = (glyph: KumikoGlyphRecord) =>
      resolvePulledLayerId(project, source, glyph.layers)
    const readLayer = (targetLayer: UfoLayerRecord) =>
      [...pool.values()].flatMap((glyph) => {
        const layerId = layerIdOf(glyph)
        const layer = glyph.layers[layerId]
        return layer && (targetLayer === defaultLayer || layer.background)
          ? [
              toUfoGlyphRecord({
                project,
                glyph,
                activeUfoId: source.ufoId,
                source,
                fileName: '',
                layerId,
                targetLayer,
              }),
            ]
          : []
      })
    const outlines = readLayer(defaultLayer)
    const backgroundLayer = source.layers.find((layer) =>
      isUfoBackgroundLayer(layer, defaultLayer)
    )
    const backgrounds = backgroundLayer ? readLayer(backgroundLayer) : []
    const metricsIn = (
      glyphRecords: typeof outlines,
      resolveBounds: ReturnType<typeof buildBoundsResolver>
    ) =>
      new Map(
        glyphRecords
          .filter((record) => composites.has(record.glyphName))
          .map((record) => [
            record.glyphName,
            glyphRecordToLayerContent(record, resolveBounds).metrics,
          ])
      )
    const metrics = metricsIn(outlines, buildBoundsResolver(outlines))
    const backgroundMetrics = metricsIn(
      backgrounds,
      buildBoundsResolver([...outlines, ...backgrounds])
    )

    for (const glyphId of composites) {
      const glyph = pool.get(glyphId)!
      const layerId = layerIdOf(glyph)
      const layer = glyph.layers[layerId]
      const next = metrics.get(glyphId)
      if (!layer || !next) {
        continue
      }
      const background = layer.background
      const nextBackground = backgroundMetrics.get(glyphId)
      if (
        isSameMetrics(layer.metrics, next) &&
        (!background ||
          !nextBackground ||
          isSameMetrics(background.metrics, nextBackground))
      ) {
        continue
      }
      const updated = {
        ...glyph,
        layers: {
          ...glyph.layers,
          [layerId]: {
            ...layer,
            metrics: next,
            background:
              background && nextBackground
                ? { ...background, metrics: nextBackground }
                : background,
          },
        },
        updatedAt: input.updatedAt,
      }
      pool.set(glyphId, updated)
      records.set(glyphId, updated)
    }
  }
}

type Metrics = { width: number; lsb: number; rsb: number }
const isSameMetrics = (left: Metrics, right: Metrics) =>
  left.width === right.width && left.lsb === right.lsb && left.rsb === right.rsb
