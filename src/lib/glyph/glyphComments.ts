import type { GlyphComment, GlyphCommentReply, GlyphData } from '@/domain'

export const GLYPH_COMMENTS_KEY = 'com.kumiko.fontEditor.comments'

export const MAX_COMMENT_LENGTH = 2000
const MAX_ID_LENGTH = 200
const MAX_COORDINATE = 1_000_000

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

// An unquoted word of digits in a .glyphs file reads as a number.
const toText = (value: unknown) =>
  typeof value === 'number' ? String(value) : value

const toCoordinate = (value: unknown) => {
  const number =
    typeof value === 'string' && value.trim() ? Number(value) : value
  return typeof number === 'number' && Math.abs(number) <= MAX_COORDINATE
    ? number
    : null
}

const TEXT_FIELDS = [
  'author',
  'login',
  'created',
  'edited',
  'doneBy',
  'doneAt',
] as const

const readReply = (value: unknown): GlyphCommentReply | null => {
  if (!isRecord(value)) return null
  const id = toText(value.id)
  const text = toText(value.text)
  if (typeof id !== 'string' || !id || id.length > MAX_ID_LENGTH) return null
  if (typeof text !== 'string') return null
  const reply: Record<string, unknown> = { ...value, id, text }
  for (const field of TEXT_FIELDS) {
    if (reply[field] === undefined) continue
    reply[field] = toText(reply[field])
    if (typeof reply[field] !== 'string') return null
  }
  return reply as unknown as GlyphCommentReply
}

const hasOwnIds = (items: { id: string }[]) =>
  new Set(items.map(({ id }) => id)).size === items.length

const readComment = (value: unknown): Omit<GlyphComment, 'masterId'> | null => {
  const base = readReply(value)
  if (!base || !isRecord(value)) return null
  const x = toCoordinate(value.x)
  const y = toCoordinate(value.y)
  if (x === null || y === null) return null
  const comment: Omit<GlyphComment, 'masterId'> = { ...base, x, y }
  if (value.done !== undefined) {
    comment.done = [true, 1, '1'].includes(value.done as never)
  }
  if (value.replies !== undefined) {
    if (!Array.isArray(value.replies)) return null
    const replies = value.replies.map(readReply)
    if (!replies.every((reply) => reply !== null) || !hasOwnIds(replies)) {
      return null
    }
    comment.replies = replies
  }
  return comment
}

// XML cannot hold control characters or half of a surrogate pair.
export const cleanCommentText = (text: string) =>
  text
    .slice(0, MAX_COMMENT_LENGTH)
    .replace(/\r\n?/g, '\n')
    .replace(/[^\n\t\P{Cc}]|[\p{Cs}\uFFFE\uFFFF]/gu, '')
    .trim()

export const readTime = (value: string | undefined) => {
  const time = value === undefined ? NaN : Date.parse(value)
  return Number.isNaN(time) ? 0 : time
}

const asList = (value: unknown) =>
  value === undefined ? [] : Array.isArray(value) ? value : [value]

export interface StoredComments {
  comments: GlyphComment[] | undefined
  // The lib without the comments, but with those that could not be read.
  rest: Record<string, unknown> | null
}

export const takeStoredComments = (
  lib: Record<string, unknown> | null | undefined,
  // What a comment without a master of its own was written on.
  masterId: string
): StoredComments => {
  if (!lib || !(GLYPH_COMMENTS_KEY in lib)) {
    return { comments: undefined, rest: lib ?? null }
  }
  const comments: GlyphComment[] = []
  const unread: unknown[] = []
  const ids = new Set<string>()
  for (const value of asList(lib[GLYPH_COMMENTS_KEY])) {
    const comment = readComment(value)
    const ownMaster = toText((value as Record<string, unknown>)?.masterId)
    const master =
      typeof ownMaster === 'string' && ownMaster ? ownMaster : masterId
    if (!comment || ids.has(comment.id)) {
      unread.push(value)
      continue
    }
    ids.add(comment.id)
    comments.push({ ...comment, masterId: master })
  }
  const rest = { ...lib }
  if (unread.length > 0) {
    rest[GLYPH_COMMENTS_KEY] = unread
  } else {
    delete rest[GLYPH_COMMENTS_KEY]
  }
  return {
    comments: comments.length > 0 ? comments : undefined,
    rest: Object.keys(rest).length > 0 ? rest : null,
  }
}

const toStored = (
  comment: GlyphComment,
  masterId: string | null,
  nameOf: (masterId: string) => string
) => {
  const { masterId: ownMaster, ...stored } = comment
  if (stored.replies?.length === 0) delete stored.replies
  return ownMaster === masterId
    ? stored
    : { ...stored, masterId: nameOf(ownMaster) }
}

export const putStoredComments = (
  lib: Record<string, unknown> | null,
  comments: GlyphComment[],
  // The master that a file is of, whose name need not be written.
  masterId: string | null,
  nameOf = (id: string) => id
): Record<string, unknown> | null => {
  if (comments.length === 0) return lib
  const list = [
    ...comments.map((comment) => toStored(comment, masterId, nameOf)),
    ...asList(lib?.[GLYPH_COMMENTS_KEY]),
  ]
  const entries = Object.entries(lib ?? {}).filter(
    ([key]) => key !== GLYPH_COMMENTS_KEY
  )
  // Font tools sort these keys, so the place stays the same when they save.
  const next = entries.findIndex(([key]) => key > GLYPH_COMMENTS_KEY)
  entries.splice(next < 0 ? entries.length : next, 0, [
    GLYPH_COMMENTS_KEY,
    list,
  ])
  return Object.fromEntries(entries)
}

// A comment is filed with the drawing it was written on. Those of a master that
// the glyph has no drawing for are filed with the first one.
export const listCommentsOfLayer = (
  glyph: Pick<GlyphData, 'comments'> & {
    layers?: Record<string, { id: string; type?: string }>
  },
  layerId: string,
  defaultMasterId: string | null | undefined
) => {
  const { comments } = glyph
  if (!comments?.length) return []
  const masterIds = Object.values(glyph.layers ?? {})
    .filter(({ type }) => (type ?? 'master') === 'master')
    .map(({ id }) => id)
  const fallback =
    defaultMasterId && masterIds.includes(defaultMasterId)
      ? defaultMasterId
      : [...masterIds].sort()[0]
  return comments.filter(
    ({ masterId }) =>
      masterId === layerId ||
      (layerId === fallback && !masterIds.includes(masterId))
  )
}

export const replaceCommentsOfLayer = (
  glyph: Parameters<typeof listCommentsOfLayer>[0],
  layerId: string,
  defaultMasterId: string | null | undefined,
  comments: GlyphComment[] | undefined
) => {
  const former = new Set(listCommentsOfLayer(glyph, layerId, defaultMasterId))
  return joinComments(
    glyph.comments?.filter((comment) => !former.has(comment)),
    comments
  )
}

// Copies of a UFO have the same comments, which are one comment each here.
export const joinComments = (
  ...lists: (GlyphComment[] | undefined)[]
): GlyphComment[] | undefined => {
  const byId = new Map<string, GlyphComment>()
  for (const comment of lists.flatMap((list) => list ?? [])) {
    if (!byId.has(comment.id)) byId.set(comment.id, comment)
  }
  return byId.size > 0 ? [...byId.values()] : undefined
}

// Files and merges give them in any order; readers count them by age.
export const listCommentsByAge = ({ comments }: Pick<GlyphData, 'comments'>) =>
  (comments ?? [])
    .map((comment) => ({ comment, time: readTime(comment.created) }))
    .sort((a, b) => a.time - b.time)
    .map(({ comment }) => comment)

export const isOpenComment = ({ done }: Pick<GlyphComment, 'done'>) => !done

export const countOpenComments = ({ comments }: Pick<GlyphData, 'comments'>) =>
  comments?.filter(isOpenComment).length ?? 0

export const hasOpenComments = ({ comments }: Pick<GlyphData, 'comments'>) =>
  comments?.some(isOpenComment) ?? false
