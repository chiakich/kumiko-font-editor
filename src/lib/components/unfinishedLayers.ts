import type { FontData, GlyphData, GlyphLayerData } from '@/domain'
import { activeLayer } from '@/domain/glyphLayer'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import { getFontVerticalBox } from '@/lib/components/componentAssembly'
import {
  findMissingParts,
  type DirectSlot,
} from '@/lib/components/missingParts'
import type { PartSlot } from '@/lib/components/radicalForms'
import { hasDrawableGlyphContent } from '@/lib/glyph/glyphBlankness'
import { isMasterLayer } from '@/lib/glyph/masterLayers'

// A master of a character that is not finished, and why.
export interface Lack {
  layerId: string
  masterId: string | null
  // None when nothing at all is drawn in this master.
  parts: string[]
}

// `glyph`: it was empty here, or something was taken out of it.
// `layer`: only this master was empty, which can be on purpose.
export type Beginning = 'glyph' | 'layer'
export type Beginnings = Record<string, Beginning>

export type PlacedPaths = (
  layerId: string
) => ReadonlyMap<string, readonly string[]> | undefined

type Font = Pick<
  FontData,
  'sources' | 'unitsPerEm' | 'lineMetricsHorizontalLayout'
>

interface Input {
  before: GlyphData | undefined
  glyph: GlyphData
  font: Font
  slots: DirectSlot[]
  begun?: Beginnings
  placed?: PlacedPaths
}

const listMasters = (glyph: GlyphData, { sources }: Font) => {
  const masters = Object.values(glyph.layers ?? {}).filter(
    (layer) =>
      isMasterLayer(layer) && sources?.[layer.associatedMasterId ?? layer.id]
  )
  if (masters.length > 0) return masters
  const layer = activeLayer(glyph)
  return isMasterLayer(layer) ? [layer] : []
}

const isBlank = ({ paths, componentRefs }: GlyphLayerData) =>
  paths.length === 0 && componentRefs.length === 0

// Of 200. A single stroke is often drawn as one with what it touches.
const THINNEST_PART = 10

const isStroke = ({ box }: PartSlot) =>
  Math.min(box.x2 - box.x1, box.y2 - box.y1) < THINNEST_PART

// Null when it cannot be told.
const listMissing = (
  layer: GlyphLayerData,
  { font, slots, placed }: Pick<Input, 'font' | 'slots' | 'placed'>
) => {
  if (layer.componentRefs.length > 0) return null
  const missing = findMissingParts(
    layer.paths,
    slots,
    {
      advanceWidth: layer.metrics.width || (font.unitsPerEm ?? 1000),
      verticalBox: getFontVerticalBox(font),
    },
    placed?.(layer.id)
  )
  if (!missing || missing.length === 0) return missing
  const parts = missing.filter((slot) => !isStroke(slot))
  return parts.length > 0 ? parts : null
}

// Moving or resizing what is there takes nothing away.
const hasLostOutlines = (before: GlyphLayerData, layer: GlyphLayerData) => {
  const ids = new Set(layer.paths.map(({ id }) => id))
  return before.paths.some(({ id }) => !ids.has(id))
}

const findBeginning = (
  layer: GlyphLayerData,
  isMissingParts: boolean,
  { before, ...input }: Input
): Beginning | undefined => {
  if (!before) return isBlank(layer) ? 'glyph' : undefined
  if (!hasDrawableGlyphContent(before)) return 'glyph'
  if (!isGlyphGeometryLoaded(before)) return undefined
  const layerBefore = before.layers?.[layer.id]
  if (!layerBefore) return isBlank(layer) ? 'layer' : undefined
  if (isBlank(layerBefore)) return 'layer'
  if (isBlank(layer)) return 'glyph'
  // What a font already lacked is how it was made.
  return isMissingParts &&
    hasLostOutlines(layerBefore, layer) &&
    listMissing(layerBefore, input)?.length === 0
    ? 'glyph'
    : undefined
}

export const judgeGlyph = (
  input: Input
): {
  // Of the masters that are not known to be complete.
  begun: Beginnings
  lacks: Lack[]
} => {
  const { glyph, font } = input
  const layers = listMasters(glyph, font)
  const isDrawn = layers.some((layer) => !isBlank(layer))
  const hasMasters = Object.keys(font.sources ?? {}).length > 1
  const begun: Beginnings = {}
  const lacks: Lack[] = []
  for (const layer of layers) {
    const missing = isBlank(layer) ? null : listMissing(layer, input)
    if (missing?.length === 0) continue
    const beginning =
      input.begun?.[layer.id] ?? findBeginning(layer, missing !== null, input)
    if (!beginning) continue
    begun[layer.id] = beginning
    if (isBlank(layer) ? isDrawn && beginning === 'glyph' : missing) {
      lacks.push({
        layerId: layer.id,
        masterId: hasMasters ? (layer.associatedMasterId ?? layer.id) : null,
        parts: [...new Set(missing?.map(({ form }) => form))],
      })
    }
  }
  return { begun, lacks }
}
