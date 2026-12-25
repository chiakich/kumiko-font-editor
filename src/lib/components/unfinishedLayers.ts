import type { FontData, GlyphData, GlyphLayerData } from '@/domain'
import { activeLayer } from '@/domain/glyphLayer'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import { getFontVerticalBox } from '@/lib/components/componentAssembly'
import {
  findMissingParts,
  type DirectSlot,
  type PartFace,
} from '@/lib/components/missingParts'
import { createInkTest, type InkHabits } from '@/lib/components/partInk'
import type { PartFrame } from '@/lib/components/partReplacement'
import { shapeOf } from '@/lib/glyph/beginningMaster'
import { hasDrawableGlyphContent } from '@/lib/glyph/glyphBlankness'
import { isMasterLayer } from '@/lib/glyph/masterLayers'

// A master of a character that is not finished, and why.
export interface Lack {
  layerId: string
  masterId: string | null
  // None when nothing at all is drawn in this master.
  parts: string[]
  // Drawn, but only as a copy of this other master.
  copyOf?: string
}

// A layer that was copied from another master, and how it looked for as long as
// nothing was drawn in it.
export interface Copy {
  of: string
  shapes: string[]
}
export type Copies = Record<string, Copy>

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

// What the finished characters of the font tell, by master.
export interface FontHabits {
  faces: ReadonlyMap<string, PartFace>
  inks: ReadonlyMap<string, InkHabits>
  // Which of them are drawn in nearly every character.
  usualMasters: ReadonlySet<string>
}

interface Input {
  // As it was before anything was done to it here.
  before: GlyphData | undefined
  glyph: GlyphData
  font: Font
  character: string
  slots: DirectSlot[]
  // Null while nothing is known about the font.
  habits: FontHabits | null
  begun?: Beginnings
  copies?: Copies
  placed?: PlacedPaths
}

export const masterIdOf = ({ associatedMasterId, id }: GlyphLayerData) =>
  associatedMasterId ?? id

export const listMasters = (glyph: GlyphData, { sources }: Font) => {
  const masters = Object.values(glyph.layers ?? {}).filter(
    (layer) => isMasterLayer(layer) && sources?.[masterIdOf(layer)]
  )
  if (masters.length > 0) return masters
  const layer = activeLayer(glyph)
  return isMasterLayer(layer) ? [layer] : []
}

// A character that was added has a layer only for the master that was shown.
const listAbsentMasters = (
  glyph: GlyphData,
  { sources }: Font
): GlyphLayerData[] => {
  const layers = Object.values(glyph.layers ?? {}).filter(isMasterLayer)
  const present = new Set(layers.map(masterIdOf))
  return layers.some((layer) => sources?.[masterIdOf(layer)])
    ? Object.keys(sources ?? {}).flatMap((id) =>
        present.has(id)
          ? []
          : {
              ...layers[0]!,
              id,
              associatedMasterId: id,
              paths: [],
              componentRefs: [],
            }
      )
    : []
}

export const isBlankLayer = ({ paths, componentRefs }: GlyphLayerData) =>
  paths.length === 0 && componentRefs.length === 0

export const frameOfLayer = (
  { metrics }: GlyphLayerData,
  font: Font
): PartFrame => ({
  advanceWidth: metrics.width || (font.unitsPerEm ?? 1000),
  verticalBox: getFontVerticalBox(font),
})

// Null when it cannot be told.
const listMissing = (
  layer: GlyphLayerData,
  { font, character, slots, habits, placed }: Omit<Input, 'before' | 'glyph'>
) => {
  if (layer.componentRefs.length > 0) return null
  const { id, paths } = layer
  const frame = frameOfLayer(layer, font)
  const masterId = masterIdOf(layer)
  const face = habits?.faces.get(masterId) ?? null
  const inks = habits?.inks.get(masterId)
  return findMissingParts(
    paths,
    slots,
    frame,
    face,
    placed?.(id),
    face && inks && slots.length > 0
      ? createInkTest({ character, paths, frame }, face, inks)
      : undefined
  )
}

// Moving or resizing what is there takes nothing away.
const hasLostOutlines = (before: GlyphLayerData, layer: GlyphLayerData) => {
  const ids = new Set(layer.paths.map(({ id }) => id))
  return before.paths.some(({ id }) => !ids.has(id))
}

const findBeginning = (
  layer: GlyphLayerData,
  isMissingParts: boolean,
  { before, glyph, begun, ...input }: Input
): Beginning | undefined => {
  if (!before) {
    // One that arrives with outlines is a copy, or came back.
    const isEmpty = Object.values(glyph.layers ?? {}).every(isBlankLayer)
    return begun?.[layer.id] ?? (isEmpty ? 'glyph' : undefined)
  }
  const layerBefore = before.layers?.[layer.id]
  // An undo brought back what was cleared.
  if (
    layerBefore &&
    !isBlankLayer(layerBefore) &&
    !hasLostOutlines(layerBefore, layer)
  ) {
    return undefined
  }
  const known = begun?.[layer.id]
  if (known) return known
  if (!hasDrawableGlyphContent(before)) return 'glyph'
  if (!isGlyphGeometryLoaded(before)) return undefined
  if (!layerBefore) return isBlankLayer(layer) ? 'layer' : undefined
  if (isBlankLayer(layerBefore)) return 'layer'
  if (isBlankLayer(layer)) return 'glyph'
  // What a font already lacked is how it was made.
  return isMissingParts && listMissing(layerBefore, input)?.length === 0
    ? 'glyph'
    : undefined
}

// Two masters of a font can be alike on purpose, so only what was copied here
// is a copy.
export const isCopy = (layer: GlyphLayerData, copies: Copies | undefined) =>
  Boolean(copies?.[layer.id]?.shapes.includes(shapeOf(layer)))

export const judgeGlyph = (
  input: Input
): {
  // Of the masters that are not known to be complete.
  begun: Beginnings
  lacks: Lack[]
  completeLayerIds: string[]
} => {
  const { glyph, font, habits } = input
  const layers = [
    ...listMasters(glyph, font),
    ...listAbsentMasters(glyph, font),
  ]
  const isDrawn = layers.some((layer) => !isBlankLayer(layer))
  const hasMasters = Object.keys(font.sources ?? {}).length > 1
  const begun: Beginnings = {}
  const lacks: Lack[] = []
  const completeLayerIds: string[] = []
  for (const layer of layers) {
    const isBlank = isBlankLayer(layer)
    const masterId = masterIdOf(layer)
    const isUsual = habits?.usualMasters.has(masterId)
    if (isCopy(layer, input.copies)) {
      const known = input.begun?.[layer.id]
      if (known) begun[layer.id] = known
      const { of: copyOf } = input.copies![layer.id]!
      lacks.push({ layerId: layer.id, masterId, parts: [], copyOf })
      continue
    }
    const missing = isBlank ? null : listMissing(layer, input)
    if (missing?.length === 0) {
      completeLayerIds.push(layer.id)
      continue
    }
    const beginning = findBeginning(layer, missing !== null, input)
    if (!beginning) continue
    begun[layer.id] = beginning
    // A font can have a master for some of its characters only.
    const isLacking = isBlank
      ? isDrawn && beginning === 'glyph' && isUsual
      : missing
    if (isLacking) {
      lacks.push({
        layerId: layer.id,
        masterId: hasMasters ? masterId : null,
        parts: [...new Set(missing?.map(({ form }) => form))],
      })
    }
  }
  return { begun, lacks, completeLayerIds }
}
