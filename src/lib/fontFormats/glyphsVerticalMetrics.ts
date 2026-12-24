import { findCustomParameter } from '@/lib/fontFormats/glyphsAxes'
import type { GlyphLayerData, GlyphVerticalMetrics } from '@/domain'
import { copyVerticalMetrics } from '@/lib/fontFormats/verticalMetrics'

type Raw = Record<string, unknown>

const toNumber = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined

// Glyphs 3 lists the values of a master in the order of the metrics of the font.
const readAscender = (master: Raw | undefined, metrics: unknown) => {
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

// Vertical origins are counted downwards from this height of the master.
export const readGlyphsOriginLine = (
  master: Raw | undefined,
  metrics: unknown
) => {
  const value = master && findCustomParameter(master, 'typoAscender')?.value
  return (
    toNumber(typeof value === 'string' && value.trim() ? +value : value) ??
    readAscender(master, metrics)
  )
}

// Heights of file values can have decimals, which sums do not keep exactly.
const roundOff = (value: number) => Math.round(value * 1e4) / 1e4

export const readGlyphsVerticalMetrics = (
  layer: Raw,
  originLine: number | undefined
): { verticalMetrics?: GlyphVerticalMetrics } => {
  const height = toNumber(layer.vertWidth)
  const fromLine = toNumber(layer.vertOrigin)
  const origin =
    fromLine === undefined || originLine === undefined
      ? undefined
      : roundOff(originLine - fromLine)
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
  originLine: number | undefined
) => {
  const { height, origin } = copyVerticalMetrics(layer).verticalMetrics ?? {}
  if (height) target.vertWidth = height
  if (typeof origin !== 'number' || originLine === undefined) return
  const own = toNumber(target.vertOrigin)
  if (own === undefined || roundOff(originLine - own) !== roundOff(origin)) {
    target.vertOrigin = roundOff(originLine - origin)
  }
}
