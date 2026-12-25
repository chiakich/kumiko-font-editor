import type { PathData } from '@/domain'
import {
  getPathsBounds,
  mapGlyphwikiBoxToFontUnits,
} from '@/lib/components/componentAssembly'
import {
  findReplaceablePart,
  type PartFrame,
} from '@/lib/components/partReplacement'
import {
  findInnerSlots,
  findPartSlots,
  type PartSlot,
} from '@/lib/components/radicalForms'
import type {
  GlyphwikiPartBox,
  GlyphwikiPartPlacement,
} from '@/lib/glyph/glyphwikiComposition'

export const isSameBox = (left: GlyphwikiPartBox, right: GlyphwikiPartBox) =>
  left.x1 === right.x1 &&
  left.y1 === right.y1 &&
  left.x2 === right.x2 &&
  left.y2 === right.y2

export const keyOfBox = ({ x1, y1, x2, y2 }: GlyphwikiPartBox) =>
  [x1, y1, x2, y2].join(',')

// A part of a character, with the parts that it is made of itself.
export interface DirectSlot extends PartSlot {
  inner: PartSlot[]
}

export const listDirectSlots = (
  compositionMap: ReadonlyMap<string, GlyphwikiPartPlacement[]>,
  character: string
): DirectSlot[] =>
  findPartSlots(compositionMap, character, (part) => part, 1).map((slot) => ({
    ...slot,
    inner: findInnerSlots(compositionMap, slot),
  }))

interface AxisFit {
  scale: number
  offset: number
}

// Where a font draws what GlyphWiki's canvas holds, in units of that canvas.
export interface PartFace {
  x: AxisFit
  y: AxisFit
  // Parts that were not found though they are drawn.
  unsureForms: ReadonlySet<string>
}

const fitBox = (
  { x1, y1, x2, y2 }: GlyphwikiPartBox,
  { x, y }: PartFace
): GlyphwikiPartBox => ({
  x1: x1 * x.scale + x.offset,
  x2: x2 * x.scale + x.offset,
  y1: y1 * y.scale + y.offset,
  y2: y2 * y.scale + y.offset,
})

const fitSlot = ({ form, box, siblings }: PartSlot, face: PartFace) => ({
  form,
  box: fitBox(box, face),
  siblings: siblings.map((sibling) => fitBox(sibling, face)),
})

// Of 200. A single stroke is often drawn as one with what it touches.
const THINNEST_PART = 10
const isStroke = ({ box }: PartSlot) =>
  Math.min(box.x2 - box.x1, box.y2 - box.y1) < THINNEST_PART

const MAX_INK_IN_PLACE = 0.25
const GRID = 12

const inkShareOf = (
  { box }: PartSlot,
  paths: PathData[],
  { advanceWidth, verticalBox }: PartFrame
) => {
  const place = mapGlyphwikiBoxToFontUnits(box, advanceWidth, verticalBox)
  const inks = paths.flatMap((path) => getPathsBounds([path]) ?? [])
  let hits = 0
  for (let index = 0; index < GRID * GRID; index += 1) {
    const x =
      place.xMin + (((index % GRID) + 0.5) / GRID) * (place.xMax - place.xMin)
    const y =
      place.yMin +
      ((Math.floor(index / GRID) + 0.5) / GRID) * (place.yMax - place.yMin)
    const isInked = inks.some(
      (ink) => x >= ink.xMin && x <= ink.xMax && y >= ink.yMin && y <= ink.yMax
    )
    if (isInked) hits += 1
  }
  return hits / (GRID * GRID)
}

// Null when the parts of the drawing cannot be told apart.
export const findMissingParts = (
  paths: PathData[],
  slots: DirectSlot[],
  frame: PartFrame,
  // Null while it is not known how the font fills the em.
  face: PartFace | null,
  // Outlines known to stand for a slot, whether or not they fill it.
  placed: ReadonlyMap<string, readonly string[]> = new Map()
): PartSlot[] | null => {
  if (slots.length === 0) return null
  const ids = new Set(paths.map(({ id }) => id))
  const getPlaced = ({ box }: PartSlot) => {
    const pathIds = placed.get(keyOfBox(box)) ?? []
    return pathIds.every((id) => ids.has(id)) ? pathIds : []
  }
  // One of the smaller parts does not fill the place of all of them.
  const places = slots.flatMap((slot) =>
    getPlaced(slot).length === 0 &&
    slot.inner.some((inner) => getPlaced(inner).length > 0)
      ? slot.inner
      : [slot]
  )
  const known = new Set(places.flatMap(getPlaced))
  const others = paths.filter(({ id }) => !known.has(id))
  const open = places.filter((slot) => getPlaced(slot).length === 0)
  if (others.length === 0) return open
  if (!face) return null

  const missing: PartSlot[] = []
  for (const slot of open) {
    const fitted = fitSlot(slot, face)
    const part = findReplaceablePart(others, fitted, frame)
    if (!part) return null
    if (part.length > 0) continue
    if (
      face.unsureForms.has(slot.form) ||
      inkShareOf(fitted, others, frame) > MAX_INK_IN_PLACE
    ) {
      return null
    }
    missing.push(slot)
  }
  const parts = missing.filter((slot) => !isStroke(slot))
  return parts.length === 0 && missing.length > 0 ? null : parts
}
