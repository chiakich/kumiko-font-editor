import type { GlyphGuideline } from '@/domain'
import { deterministicStringify } from '@/domain/deterministicStringify'

// Ids may be made from the position in the list, which says nothing.
const describe = (guide: GlyphGuideline) =>
  deterministicStringify({ ...guide, id: undefined })

// A guide that says what the file says is written the way the file has it.
export const reuseUnchangedGuides = <Raw>(
  guidelines: GlyphGuideline[],
  raws: Raw[],
  parse: (raw: Raw, index: number) => GlyphGuideline,
  serialize: (guide: GlyphGuideline) => unknown
): unknown[] => {
  const rawByContent = new Map(
    raws.map((raw, index) => [describe(parse(raw, index)), raw])
  )
  return guidelines.map(
    (guide) => rawByContent.get(describe(guide)) ?? serialize(guide)
  )
}
