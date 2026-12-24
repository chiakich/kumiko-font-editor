import type { FontData, GlyphData, GlyphLayerData } from '@/domain'
import { activeLayer } from '@/domain/glyphLayer'
import { readFontTables } from '@/lib/fontFormats/cmapTable'
import { getGlyphUnicodes } from '@/lib/glyph/glyphUnicode'

const UFO_ORIGIN_KEY = 'public.verticalOrigin'

const EAST_ASIAN =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}\p{Script=Hangul}\u3001\u3002]/u

type LineMetrics = FontData['lineMetricsHorizontalLayout']

// The top of the em square, placed in the middle of the line.
export const getDefaultVerticalOrigin = (
  lineMetrics: LineMetrics,
  unitsPerEm: number
) => {
  const ascender = lineMetrics?.ascender?.value
  const descender = lineMetrics?.descender?.value
  return ascender === undefined || descender === undefined
    ? Math.round(unitsPerEm * 0.88)
    : Math.round((ascender - Math.abs(descender) + unitsPerEm) / 2)
}

const getOwnOrigin = ({ verticalMetrics, sourceData }: GlyphLayerData) => {
  const ufo = sourceData?.ufo as { lib?: Record<string, unknown> } | undefined
  const fromUfo = ufo?.lib?.[UFO_ORIGIN_KEY]
  return (
    verticalMetrics?.origin ??
    (typeof fromUfo === 'number' ? fromUfo : undefined)
  )
}

// For a layer of another master, which has no UFO file yet.
export const copyVerticalMetrics = (layer: GlyphLayerData | undefined) => {
  const origin = layer && getOwnOrigin(layer)
  return layer?.verticalMetrics || origin !== undefined
    ? {
        verticalMetrics: {
          ...layer?.verticalMetrics,
          ...(origin !== undefined && { origin }),
        },
      }
    : {}
}

export const withUfoVerticalOrigin = (
  lib: Record<string, unknown> | null,
  origin: number | null | undefined
) =>
  origin === undefined || origin === null
    ? lib
    : { ...lib, [UFO_ORIGIN_KEY]: origin }

// Fonts without a script that is set vertically do not have these tables.
export const isSetVertically = (glyphs: GlyphData[]) =>
  glyphs.some((glyph) => {
    const layer = activeLayer(glyph)
    return (
      Boolean(layer.verticalMetrics?.height) ||
      getOwnOrigin(layer) !== undefined ||
      getGlyphUnicodes(glyph).some((unicode) =>
        EAST_ASIAN.test(String.fromCodePoint(Number.parseInt(unicode, 16)))
      )
    )
  })

export interface GlyphVerticalPlace {
  advance: number
  origin: number
}

export type FontLines = Pick<
  FontData,
  'unitsPerEm' | 'lineMetricsHorizontalLayout'
>

// Of glyphs that say nothing of their own.
export const getUsualVerticalPlace = (
  fontLines: FontLines | undefined
): GlyphVerticalPlace => {
  const advance = fontLines?.unitsPerEm ?? 1000
  return {
    advance,
    origin: getDefaultVerticalOrigin(
      fontLines?.lineMetricsHorizontalLayout,
      advance
    ),
  }
}

const clamp = (value: number, least: number, most: number) =>
  Math.min(most, Math.max(least, Math.round(value)))

export const getLayerVerticalPlace = (
  layer: GlyphLayerData,
  defaultOrigin: number,
  unitsPerEm: number
): GlyphVerticalPlace => ({
  // UFO files say 0 where nothing was set.
  advance: clamp(layer.verticalMetrics?.height || unitsPerEm, 0, 0xffff),
  origin: clamp(getOwnOrigin(layer) ?? defaultOrigin, -0x8000, 0x7fff),
})

export const getVerticalPlace = (
  glyph: GlyphData,
  defaultOrigin: number,
  unitsPerEm: number
) => getLayerVerticalPlace(activeLayer(glyph), defaultOrigin, unitsPerEm)

const VHEA_SIZE = 36
const VORG_HEADER_SIZE = 8

export const makeVerticalTables = (
  glyphs: Array<GlyphVerticalPlace & { yMin: number; yMax: number }>,
  defaultOrigin: number,
  unitsPerEm: number
) => {
  const last = glyphs.length - 1
  const longCount =
    glyphs.findLastIndex(({ advance }) => advance !== glyphs[last].advance) + 2
  const vmtx = new DataView(
    new ArrayBuffer(longCount * 4 + (glyphs.length - longCount) * 2)
  )
  const inked = glyphs.filter(({ yMin, yMax }) => yMax > yMin)
  const topOf = ({ origin, yMax }: (typeof glyphs)[number]) => origin - yMax
  glyphs.forEach((glyph, index) => {
    const bearing = topOf(glyph)
    if (index < longCount) {
      vmtx.setUint16(index * 4, glyph.advance)
      vmtx.setInt16(index * 4 + 2, bearing)
    } else {
      vmtx.setInt16(longCount * 4 + (index - longCount) * 2, bearing)
    }
  })

  const least = (values: number[]) =>
    values.reduce((left, right) => Math.min(left, right), values[0] ?? 0)
  const vhea = new DataView(new ArrayBuffer(VHEA_SIZE))
  vhea.setUint32(0, 0x00011000)
  vhea.setInt16(4, Math.round(unitsPerEm / 2))
  vhea.setInt16(6, -Math.round(unitsPerEm / 2))
  vhea.setUint16(10, -least(glyphs.map(({ advance }) => -advance)))
  vhea.setInt16(12, least(inked.map(topOf)))
  vhea.setInt16(
    14,
    least(inked.map(({ advance, origin, yMin }) => advance - origin + yMin))
  )
  vhea.setInt16(16, -least(inked.map(({ origin, yMin }) => yMin - origin)))
  vhea.setInt16(20, 1)
  vhea.setUint16(34, longCount)

  const moved = glyphs.flatMap(({ origin }, index) =>
    origin === defaultOrigin ? [] : [{ index, origin }]
  )
  const vorg = new DataView(
    new ArrayBuffer(VORG_HEADER_SIZE + moved.length * 4)
  )
  vorg.setUint16(0, 1)
  vorg.setInt16(4, defaultOrigin)
  vorg.setUint16(6, moved.length)
  moved.forEach(({ index, origin }, at) => {
    vorg.setUint16(VORG_HEADER_SIZE + at * 4, index)
    vorg.setInt16(VORG_HEADER_SIZE + 2 + at * 4, origin)
  })
  return {
    vhea: new Uint8Array(vhea.buffer),
    vmtx: new Uint8Array(vmtx.buffer),
    VORG: new Uint8Array(vorg.buffer),
  }
}

const viewOf = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

const makeVerticalMetricsReader = (
  tables: ReadonlyMap<string, Uint8Array>,
  lineMetrics: LineMetrics,
  unitsPerEm: number
) => {
  const vheaBytes = tables.get('vhea')
  const vmtxBytes = tables.get('vmtx')
  if (!vheaBytes || !vmtxBytes || vheaBytes.length < VHEA_SIZE) {
    return () => undefined
  }
  const vmtx = viewOf(vmtxBytes)
  const longCount = viewOf(vheaBytes).getUint16(34)
  const vorgBytes = tables.get('VORG')
  const vorg = vorgBytes && viewOf(vorgBytes)
  const moved = new Map(
    vorg &&
      Array.from({ length: vorg.getUint16(6) }, (_, at) => [
        vorg.getUint16(VORG_HEADER_SIZE + at * 4),
        vorg.getInt16(VORG_HEADER_SIZE + 2 + at * 4),
      ])
  )
  const sharedOrigin = vorg?.getInt16(4)
  const usualOrigin = getDefaultVerticalOrigin(lineMetrics, unitsPerEm)

  return (index: number, yMax: number | undefined) => {
    const isLong = index < longCount
    const advanceAt = Math.min(index, longCount - 1) * 4
    const bearingAt = isLong
      ? index * 4 + 2
      : longCount * 4 + (index - longCount) * 2
    if (longCount === 0 || bearingAt + 2 > vmtx.byteLength) return undefined
    const height = vmtx.getUint16(advanceAt)
    const origin =
      sharedOrigin !== undefined
        ? (moved.get(index) ?? sharedOrigin)
        : yMax === undefined
          ? undefined
          : Math.round(vmtx.getInt16(bearingAt) + yMax)
    const verticalMetrics = {
      ...(height === unitsPerEm ? {} : { height }),
      // Bounds are rounded.
      ...(origin === undefined || Math.abs(origin - usualOrigin) <= 1
        ? {}
        : { origin }),
    }
    return Object.keys(verticalMetrics).length > 0 ? verticalMetrics : undefined
  }
}

type VerticalMetricsReader = (
  index: number,
  yMax: number | undefined
) => { height?: number; origin?: number } | undefined

// Tells the vertical metrics of a glyph that differ from the usual ones.
export const readVerticalMetrics = (
  font: ArrayBuffer,
  lineMetrics: LineMetrics,
  unitsPerEm: number
): VerticalMetricsReader => {
  try {
    return makeVerticalMetricsReader(
      readFontTables(font),
      lineMetrics,
      unitsPerEm
    )
  } catch {
    // The rest of a font with damaged tables can still be of use.
    return () => undefined
  }
}
