import type { GlyphComment } from '@/domain'
import { parseGlifText, serializeGlifRecord } from '@/lib/fontFormats/ufoGlif'
import type { UfoTextStyle } from '@/lib/fontFormats/ufoTextStyle'
import type { UfoGlyphRecord } from '@/lib/fontFormats/ufoTypes'
import { canonicalJson } from '@/lib/git/derivedPlistMerge'
import { mergeComments, shareComments } from '@/lib/glyph/glyphCommentMerge'
import {
  GLYPH_COMMENTS_KEY,
  putStoredComments,
  takeStoredComments,
} from '@/lib/glyph/glyphComments'
import type { SyncConflictResolution } from '@/lib/github/sync/types'

type GlifRecord = ReturnType<typeof parseGlifText>

interface GlyphFile {
  text: string
  record: GlifRecord
  comments: GlyphComment[] | undefined
  unread: unknown[]
  // Everything but the comments.
  drawing: string
}

const readGlyphFile = (text: string): GlyphFile => {
  const record = parseGlifText(text, '')
  const { comments, rest } = takeStoredComments(record.lib, '')
  const lib = { ...rest }
  const unread = lib[GLYPH_COMMENTS_KEY]
  delete lib[GLYPH_COMMENTS_KEY]
  return {
    text,
    record,
    comments,
    unread: Array.isArray(unread) ? unread : [],
    drawing: canonicalJson({
      ...record,
      sourceHash: null,
      glifStyle: null,
      lib: Object.keys(lib).length > 0 ? lib : null,
    }),
  }
}

const mergeUnread = (base: unknown[], ours: unknown[], theirs: unknown[]) => {
  const keysOf = (list: unknown[]) => new Set(list.map(canonicalJson))
  const [baseKeys, ourKeys, theirKeys] = [base, ours, theirs].map(keysOf)
  return [
    ...theirs.filter((item) => {
      const key = canonicalJson(item)
      return ourKeys.has(key) || !baseKeys.has(key)
    }),
    ...ours.filter((item) => {
      const key = canonicalJson(item)
      return !theirKeys.has(key) && !baseKeys.has(key)
    }),
  ]
}

// As a file holds them, or undefined where there are none.
const toStoredList = (comments: GlyphComment[] = [], unread: unknown[] = []) =>
  putStoredComments(
    unread.length > 0 ? { [GLYPH_COMMENTS_KEY]: unread } : null,
    comments,
    ''
  )?.[GLYPH_COMMENTS_KEY] as unknown[] | undefined

export interface MergedGlyphFile {
  // Whose drawing is kept, or null where both sides changed it.
  drawing: 'ours' | 'theirs' | null
  // Nothing of ours is in what this drawing makes of it.
  isTheirs: (drawing: 'ours' | 'theirs') => boolean
  storedComments: unknown[] | undefined
  textFor: (
    drawing: 'ours' | 'theirs',
    style?: Partial<UfoTextStyle> | null
  ) => string
}

// Null where the comments have no part in the difference, or where the file holds
// another glyph on each side.
export const mergeGlyphFiles = (texts: {
  base: string | null
  // What was sent of ours, which may be upstream by now.
  sent: string | null
  ours: string
  theirs: string
}): MergedGlyphFile | null => {
  if (
    !Object.values(texts).some((text) => text?.includes(GLYPH_COMMENTS_KEY))
  ) {
    return null
  }
  let files: Record<'ours' | 'theirs', GlyphFile>
  let former: Record<'base' | 'sent', GlyphFile | null>
  try {
    const [base, sent] = [texts.base, texts.sent].map((text) =>
      text === null ? null : readGlyphFile(text)
    )
    former = { base, sent }
    files = {
      ours: readGlyphFile(texts.ours),
      theirs: readGlyphFile(texts.theirs),
    }
  } catch {
    return null
  }
  const { base, sent } = former
  const { ours, theirs } = files
  if (ours.record.glyphName !== theirs.record.glyphName) {
    return null
  }
  const sharedDrawing =
    sent?.drawing === theirs.drawing ? theirs.drawing : base?.drawing
  const drawing =
    ours.drawing === theirs.drawing || ours.drawing === sharedDrawing
      ? 'theirs'
      : theirs.drawing === sharedDrawing
        ? 'ours'
        : null
  const sentUnread = new Set(sent?.unread.map(canonicalJson))
  const unread = mergeUnread(
    [
      ...(base?.unread ?? []),
      ...theirs.unread.filter((item) => sentUnread.has(canonicalJson(item))),
    ],
    ours.unread,
    theirs.unread
  )
  const comments = mergeComments(
    sent
      ? shareComments(base?.comments, sent.comments, theirs.comments)
      : base?.comments,
    ours.comments,
    theirs.comments
  )
  const storedComments = toStoredList(comments, unread)

  return {
    drawing,
    isTheirs: (side) =>
      side === 'theirs' &&
      canonicalJson(storedComments ?? null) ===
        canonicalJson(toStoredList(theirs.comments, theirs.unread) ?? null),
    storedComments,
    textFor: (side, style) => {
      const { record, text } = files[side]
      const own = record.lib?.[GLYPH_COMMENTS_KEY]
      if (
        canonicalJson(own ?? null) === canonicalJson(storedComments ?? null)
      ) {
        return text
      }
      const { rest } = takeStoredComments(record.lib, '')
      const lib = { ...rest }
      if (unread.length > 0) lib[GLYPH_COMMENTS_KEY] = unread
      else delete lib[GLYPH_COMMENTS_KEY]
      const merged = putStoredComments(lib, comments, '')
      return serializeGlifRecord(
        {
          ...record,
          lib: merged && Object.keys(merged).length > 0 ? merged : null,
        } as UfoGlyphRecord,
        style
      )
    },
  }
}

export const pickDrawing = (
  { drawing }: MergedGlyphFile,
  resolution: SyncConflictResolution | undefined
) =>
  resolution
    ? resolution === 'keepLocal'
      ? 'ours'
      : 'theirs'
    : (drawing ?? 'theirs')

// The same but for the way it is written.
export const isSameGlyphFile = (a: string, b: string) => {
  try {
    const [left, right] = [a, b].map((text) => {
      const { drawing, comments, unread } = readGlyphFile(text)
      return canonicalJson([drawing, toStoredList(comments, unread) ?? null])
    })
    return left === right
  } catch {
    return false
  }
}

// Kumiko does not write code points to backgrounds.
export const isSameBackgroundFile = (a: string, b: string) => {
  const [left, right] = [a, b].map((text) =>
    text.replace(/<unicode\b[^>]*>/g, '')
  )
  return isSameGlyphFile(left!, right!)
}

// A new name brings a new code point along.
export const isRenamedOnly = (a: string, b: string) => {
  const [left, right] = [a, b].map((text) =>
    text.replace(/<glyph\b[^>]*>/, '<glyph name="glyph" format="2">')
  )
  return isSameBackgroundFile(left!, right!)
}
