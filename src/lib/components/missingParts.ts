import type { PathData } from '@/domain'
import {
  findReplaceablePart,
  type PartFrame,
} from '@/lib/components/partReplacement'
import { findPartSlots, type PartSlot } from '@/lib/components/radicalForms'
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

// The parts a character is made of, without the parts of these.
export const listDirectSlots = (
  compositionMap: ReadonlyMap<string, GlyphwikiPartPlacement[]>,
  character: string
) => findPartSlots(compositionMap, character, (part) => part, 1)

// Null when the parts of the drawing cannot be told apart.
export const findMissingParts = (
  paths: PathData[],
  slots: PartSlot[],
  frame: PartFrame,
  // Outlines known to stand for a slot, whether or not they fill it.
  placed: ReadonlyMap<string, readonly string[]> = new Map()
): PartSlot[] | null => {
  if (slots.length === 0) return null
  const ids = new Set(paths.map(({ id }) => id))
  const known = new Set(
    slots.flatMap(({ box }) => {
      const pathIds = placed.get(keyOfBox(box)) ?? []
      return pathIds.length > 0 && pathIds.every((id) => ids.has(id))
        ? pathIds
        : []
    })
  )
  const others = paths.filter(({ id }) => !known.has(id))
  const missing: PartSlot[] = []
  for (const slot of slots) {
    if (placed.get(keyOfBox(slot.box))?.some((id) => known.has(id))) continue
    const part = findReplaceablePart(others, slot, frame)
    if (!part) return null
    if (part.length === 0) missing.push(slot)
  }
  return missing
}
