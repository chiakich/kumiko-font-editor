import type { GlyphComment, GlyphCommentReply } from '@/domain'
import { readTime } from '@/lib/glyph/glyphComments'
import { deterministicStringify } from '@/domain/deterministicStringify'

type Item = GlyphCommentReply | GlyphComment
type Fields = Record<string, unknown>

// Who marked it and when say nothing without each other.
const DONE_FIELDS = ['done', 'doneBy', 'doneAt']

const valueOf = (item: Fields, field: string) =>
  DONE_FIELDS.includes(field)
    ? DONE_FIELDS.map((name) => item[name] ?? null)
    : item[field]

const isSame = (a: unknown, b: unknown) =>
  a === b || deterministicStringify([a]) === deterministicStringify([b])

const timeOf = (item: Item, field: string) => {
  const { doneAt, edited, created } = item as GlyphComment
  const own = readTime(DONE_FIELDS.includes(field) ? doneAt : edited)
  return own || readTime(created)
}

const mergeItem = <T extends Item>(base: T | undefined, ours: T, theirs: T) => {
  const former = { ...base } as Fields
  const own = { ...ours } as Fields
  const other = { ...theirs } as Fields
  const merged: Fields = {}
  for (const field of Object.keys({ ...other, ...own })) {
    if (field === 'replies') {
      merged[field] = mergeItems(
        former[field] as GlyphCommentReply[] | undefined,
        own[field] as GlyphCommentReply[] | undefined,
        other[field] as GlyphCommentReply[] | undefined
      )
      continue
    }
    const [was, mine, value] = [former, own, other].map((item) =>
      valueOf(item, field)
    )
    const takesOurs =
      !isSame(mine, was) &&
      (isSame(value, was) || timeOf(ours, field) > timeOf(theirs, field))
    const chosen = (takesOurs ? own : other)[field]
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

// What was sent and is upstream now is common to both sides, though the commit
// they last shared does not say so.
const shareItems = <T extends Item>(
  base: T[] = [],
  sent: T[] = [],
  theirs: T[] = []
): T[] => {
  const baseById = new Map(base.map((item) => [item.id, item]))
  const sentById = new Map(sent.map((item) => [item.id, item]))
  const shared = theirs.flatMap((item) => {
    const own = sentById.get(item.id)
    if (!own) return []
    const [former, mine, other] = [baseById.get(item.id), own, item].map(
      (version) => ({ ...version }) as Fields
    )
    const fields = Object.keys({ ...former, ...mine, ...other }).map(
      (field) => {
        const isShared = isSame(valueOf(mine, field), valueOf(other, field))
        return [
          field,
          field === 'replies'
            ? shareItems(
                former[field] as GlyphCommentReply[] | undefined,
                mine[field] as GlyphCommentReply[] | undefined,
                other[field] as GlyphCommentReply[] | undefined
              )
            : (isShared ? other : former)[field],
        ]
      }
    )
    return [Object.fromEntries(fields) as T]
  })
  const theirIds = new Set(theirs.map(({ id }) => id))
  return [
    ...shared,
    ...base.filter(({ id }) => sentById.has(id) !== theirIds.has(id)),
  ]
}

export const shareComments = (
  base: GlyphComment[] | undefined,
  sent: GlyphComment[] | undefined,
  theirs: GlyphComment[] | undefined
) => shareItems(base, sent, theirs)

export const mergeComments = (
  base: GlyphComment[] | undefined,
  ours: GlyphComment[] | undefined,
  theirs: GlyphComment[] | undefined
) => mergeItems(base, ours, theirs)
