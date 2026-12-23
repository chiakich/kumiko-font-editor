import type { GlyphComment } from '@/domain'
import { parseGlifText, serializeGlifRecord } from '@/lib/fontFormats/ufoGlif'
import type { UfoTextStyle } from '@/lib/fontFormats/ufoTextStyle'
import type { UfoGlyphRecord } from '@/lib/fontFormats/ufoTypes'
import { canonicalJson } from '@/lib/git/derivedPlistMerge'
import { mergeComments } from '@/lib/glyph/glyphCommentMerge'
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

export interface MergedGlyphFile {
  // Whose drawing is kept, or null where both sides changed it.
  drawing: 'ours' | 'theirs' | null
  // As a file holds them, or undefined where none are left.
  storedComments: unknown[] | undefined
  textFor: (
    drawing: 'ours' | 'theirs',
    style?: Partial<UfoTextStyle> | null
  ) => string
}

// Null where the comments have no part in the difference.
export const mergeGlyphFiles = (texts: {
  base: string | null
  ours: string
  theirs: string
}): MergedGlyphFile | null => {
  if (
    ![texts.base, texts.ours, texts.theirs].some((text) =>
      text?.includes(GLYPH_COMMENTS_KEY)
    )
  ) {
    return null
  }
  let files: { base: GlyphFile | null; ours: GlyphFile; theirs: GlyphFile }
  try {
    files = {
      base: texts.base === null ? null : readGlyphFile(texts.base),
      ours: readGlyphFile(texts.ours),
      theirs: readGlyphFile(texts.theirs),
    }
  } catch {
    return null
  }
  const { base, ours, theirs } = files
  const drawing =
    ours.drawing === theirs.drawing || ours.drawing === base?.drawing
      ? 'theirs'
      : theirs.drawing === base?.drawing
        ? 'ours'
        : null
  const unread = mergeUnread(base?.unread ?? [], ours.unread, theirs.unread)
  const withComments = (lib: Record<string, unknown> | null) =>
    putStoredComments(
      lib,
      mergeComments(base?.comments, ours.comments, theirs.comments),
      ''
    )
  const storedComments = withComments(
    unread.length > 0 ? { [GLYPH_COMMENTS_KEY]: unread } : null
  )?.[GLYPH_COMMENTS_KEY] as unknown[] | undefined

  return {
    drawing,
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
      const merged = withComments(lib)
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
) => drawing ?? (resolution === 'keepLocal' ? 'ours' : 'theirs')
