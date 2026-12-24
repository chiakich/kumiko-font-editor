import type { PathData } from '@/domain'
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

// Null when the parts of the drawing cannot be told apart.
export const findMissingParts = (
  paths: PathData[],
  slots: DirectSlot[],
  frame: PartFrame,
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
  const missing: PartSlot[] = []
  for (const slot of places) {
    if (getPlaced(slot).length > 0) continue
    const part = findReplaceablePart(others, slot, frame)
    if (!part) return null
    if (part.length === 0) missing.push(slot)
  }
  return missing
}
