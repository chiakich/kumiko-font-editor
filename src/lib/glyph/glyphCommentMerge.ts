import type { GlyphComment, GlyphCommentReply } from '@/domain'
import { readTime } from '@/lib/glyph/glyphComments'
import { deterministicStringify } from '@/domain/deterministicStringify'

type Item = GlyphCommentReply | GlyphComment
type Fields = Record<string, unknown>

const DONE_FIELDS = new Set(['done', 'doneBy', 'doneAt'])

const isSame = (a: unknown, b: unknown) =>
  a === b || deterministicStringify([a]) === deterministicStringify([b])

const timeOf = (item: Item, field: string) => {
  const { doneAt, edited, created } = item as GlyphComment
  const own = readTime(DONE_FIELDS.has(field) ? doneAt : edited)
  return own || readTime(created)
}

const mergeItem = <T extends Item>(base: T | undefined, ours: T, theirs: T) => {
  const former = { ...base } as Fields
  const own = { ...ours } as Fields
  const other = { ...theirs } as Fields
  const merged: Fields = {}
  for (const field of Object.keys({ ...other, ...own })) {
    const value = other[field]
    if (field === 'replies') {
      merged[field] = mergeItems(
        former[field] as GlyphCommentReply[] | undefined,
        own[field] as GlyphCommentReply[] | undefined,
        value as GlyphCommentReply[] | undefined
      )
      continue
    }
    const takesOurs =
      !isSame(own[field], former[field]) &&
      (isSame(value, former[field]) ||
        timeOf(ours, field) > timeOf(theirs, field))
    const chosen = takesOurs ? own[field] : value
    if (chosen !== undefined) merged[field] = chosen
  }
  return merged as unknown as T
}

// What either side deleted stays deleted, even if the other one edited it.
const mergeItems = <T extends Item>(
  base: T[] = [],
  ours: T[] = [],
  theirs: T[] = []
): T[] => {
  const baseById = new Map(base.map((item) => [item.id, item]))
  const oursById = new Map(ours.map((item) => [item.id, item]))
  const theirIds = new Set(theirs.map(({ id }) => id))
  return [
    ...theirs.flatMap((item) => {
      const own = oursById.get(item.id)
      if (own) return [mergeItem(baseById.get(item.id), own, item)]
      return baseById.has(item.id) ? [] : [item]
    }),
    ...ours.filter(({ id }) => !theirIds.has(id) && !baseById.has(id)),
  ]
}

export const mergeComments = (
  base: GlyphComment[] | undefined,
  ours: GlyphComment[] | undefined,
  theirs: GlyphComment[] | undefined
) => mergeItems(base, ours, theirs)
