import type { GlyphLayerData, GlyphVerticalMetrics } from '@/domain'
import { copyVerticalMetrics } from '@/lib/fontFormats/verticalMetrics'

type Raw = Record<string, unknown>

const toNumber = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined

// Glyphs 3 lists the values of a master in the order of the metrics of the font.
export const readGlyphsAscender = (
  master: Raw | undefined,
  metrics: unknown
) => {
  if (!Array.isArray(master?.metricValues)) return toNumber(master?.ascender)
  const index = Array.isArray(metrics)
    ? metrics.findIndex(
        (metric: Raw) => metric.type === 'ascender' && !metric.filter
      )
    : -1
  return index < 0
    ? undefined
    : toNumber((master.metricValues[index] as Raw | undefined)?.pos ?? 0)
}

// Glyphs counts the origin downwards from the ascender of the master.
export const readGlyphsVerticalMetrics = (
  layer: Raw,
  ascender: number | undefined
): { verticalMetrics?: GlyphVerticalMetrics } => {
  const height = toNumber(layer.vertWidth)
  const fromAscender = toNumber(layer.vertOrigin)
  const origin =
    fromAscender === undefined || ascender === undefined
      ? undefined
      : ascender - fromAscender
  return height === undefined && origin === undefined
    ? {}
    : {
        verticalMetrics: {
          ...(height !== undefined && { height }),
          ...(origin !== undefined && { origin }),
        },
      }
}

export const writeGlyphsVerticalMetrics = (
  target: Raw,
  layer: GlyphLayerData,
  ascender: number | undefined
) => {
  const { height, origin } = copyVerticalMetrics(layer).verticalMetrics ?? {}
  if (height) target.vertWidth = height
  if (typeof origin === 'number' && ascender !== undefined) {
    target.vertOrigin = ascender - origin
  }
}
