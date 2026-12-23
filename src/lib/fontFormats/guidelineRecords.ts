import type { GlyphGuideline } from '@/domain'
import { deterministicStringify } from '@/domain/deterministicStringify'

type ParseGuide = (raw: unknown, index: number) => GlyphGuideline | null

// Ids may be made from the position in the list, which says nothing.
const describe = (guide: GlyphGuideline) =>
  deterministicStringify({ ...guide, id: undefined })

export const parseGuides = (
  raws: unknown[],
  parse: ParseGuide
): GlyphGuideline[] => raws.flatMap((raw, index) => parse(raw, index) ?? [])

// A guide that says what the file says is written the way the file has it.
// Entries that cannot be read were never shown, so they stay where they are.
export const reuseUnchangedGuides = (
  guidelines: GlyphGuideline[],
  raws: unknown[],
  parse: ParseGuide,
  serialize: (guide: GlyphGuideline) => unknown
): unknown[] => {
  const known = new Map<string, Array<{ id: string; index: number }>>()
  const unreadable: number[] = []
  raws.forEach((raw, index) => {
    const guide = parse(raw, index)
    if (!guide) {
      unreadable.push(index)
      return
    }
    const key = describe(guide)
    known.set(key, [...(known.get(key) ?? []), { id: guide.id, index }])
  })

  const list = guidelines.map((guide) => {
    const alike = known.get(describe(guide)) ?? []
    const sameId = alike.findIndex(({ id }) => id === guide.id)
    const [match] = alike.splice(Math.max(0, sameId), 1)
    return match
      ? { index: match.index, value: raws[match.index] }
      : { index: null, value: serialize(guide) }
  })
  for (const index of unreadable) {
    const before = list.findLastIndex(
      (item) => item.index !== null && item.index < index
    )
    const after = list.findIndex(
      (item) => item.index !== null && item.index > index
    )
    const at = before >= 0 ? before + 1 : after >= 0 ? after : list.length
    list.splice(at, 0, { index, value: raws[index] })
  }
  return list.map(({ value }) => value)
}
