import type {
  GlyphwikiPartBox,
  GlyphwikiPartPlacement,
} from '@/lib/glyph/glyphwikiComposition'
import {
  composeNestedPartBox,
  unionBoxes,
} from '@/lib/glyph/glyphwikiComposition'

// In GlyphWiki's canonical characters; 阝 and 月 each stand for two radicals.
const RADICAL_FORMS = [
  '人亻𠆢',
  '刀刂',
  '卩㔾',
  '巛川',
  '心忄㣺',
  '手扌龵',
  '攴攵',
  '水氵氺',
  '火灬',
  '爪爫',
  '牛牜',
  '犬犭',
  '玉王𤣩',
  '示礻',
  '竹𥫗',
  '糸糹纟',
  '网罒',
  '羊𦍌',
  '老耂',
  '肉月',
  '艸艹',
  '衣衤',
  '言訁讠',
  '足𧾷',
  '辵辶',
  '邑阝',
  '阜阝',
  '金釒钅',
  '食飠饣',
].map((forms) => Array.from(forms))

export const getRadicalForms = (character: string) => {
  const forms = RADICAL_FORMS.filter((group) => group.includes(character))
  return forms.length > 0 ? [...new Set(forms.flat())] : [character]
}

export const isSameBox = (left: GlyphwikiPartBox, right: GlyphwikiPartBox) =>
  left.x1 === right.x1 &&
  left.y1 === right.y1 &&
  left.x2 === right.x2 &&
  left.y2 === right.y2

// Where a part sits in a character, and what else fills the character.
export interface PartSlot {
  form: string
  box: GlyphwikiPartBox
  siblings: GlyphwikiPartBox[]
}

export const findPartSlots = (
  compositionMap: ReadonlyMap<string, GlyphwikiPartPlacement[]>,
  character: string,
  toForm: (partCharacter: string) => string | null,
  maxDepth = 2
): PartSlot[] => {
  const slots: PartSlot[] = []

  const walk = (
    target: string,
    mapBox: (box: GlyphwikiPartBox) => GlyphwikiPartBox,
    outside: GlyphwikiPartBox[],
    depth: number
  ) => {
    const parts = compositionMap.get(target) ?? []
    const boxes = parts.map((part) => mapBox(part.box))
    parts.forEach((part, index) => {
      const box = boxes[index]!
      const siblings = [
        ...outside,
        ...boxes.filter((_, sibling) => sibling !== index),
      ]
      const form = toForm(part.char)
      if (form) {
        slots.push({ form, box, siblings })
        return
      }
      const nested = compositionMap.get(part.char)
      if (depth < maxDepth && nested && part.char !== target) {
        const union = unionBoxes(nested.map((inner) => inner.box))
        walk(
          part.char,
          (inner) => mapBox(composeNestedPartBox(part.box, union, inner)),
          siblings,
          depth + 1
        )
      }
    })
  }

  walk(character, (box) => box, [], 1)
  return slots
}

// What stands beside the part in a slot, up to the whole character, and the
// smallest character that it is a part of there.
export const findNeighbours = (
  compositionMap: ReadonlyMap<string, GlyphwikiPartPlacement[]>,
  character: string,
  { box }: PartSlot
): { parent: string; beside: PartSlot[] } | null => {
  const walk = (
    parent: string,
    slots: PartSlot[],
    outside: PartSlot[],
    depth: number
  ): ReturnType<typeof findNeighbours> => {
    const besideOf = (slot: PartSlot) => [
      ...outside,
      ...slots.filter((other) => other !== slot),
    ]
    const found = slots.find((slot) => isSameBox(slot.box, box))
    if (found) return { parent, beside: besideOf(found) }
    if (depth >= 2) return null
    for (const slot of slots) {
      const inner = findInnerSlots(compositionMap, slot)
      const result = walk(slot.form, inner, besideOf(slot), depth + 1)
      if (result) return result
    }
    return null
  }
  const slots = findPartSlots(compositionMap, character, (part) => part, 1)
  return walk(character, slots, [], 1)
}

// The parts of the part in a slot, at the same places as above.
export const findInnerSlots = (
  compositionMap: ReadonlyMap<string, GlyphwikiPartPlacement[]>,
  { form, box, siblings }: PartSlot
): PartSlot[] => {
  const parts = compositionMap.get(form) ?? []
  if (parts.length < 2) return []
  const union = unionBoxes(parts.map((part) => part.box))
  const boxes = parts.map((part) => composeNestedPartBox(box, union, part.box))
  return parts.map((part, index) => ({
    form: part.char,
    box: boxes[index]!,
    siblings: [...siblings, ...boxes.filter((_, other) => other !== index)],
  }))
}
