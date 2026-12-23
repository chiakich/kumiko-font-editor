import type {
  FontData,
  GlyphComment,
  GlyphCommentReply,
  GlyphData,
} from '@/domain'
import {
  findSourceIdAtLocation,
  getShownLayer,
  isInterpolatedEditLocation,
} from '@/font/designspaceLocation'
import { listCommentsByAge } from '@/lib/glyph/glyphComments'
import type { GlobalState, OpenComment } from '@/store'

// A repository can hold any number of them.
export const MAX_SHOWN_COMMENTS = 200

export interface NumberedComment {
  comment: GlyphComment
  number: number
  // Set for one that was written on another master.
  masterName: string | null
}

export const getCommentMasterId = (
  state: Pick<
    GlobalState,
    'activeMasterId' | 'editLocation' | 'fontData' | 'selectedLayerId'
  >,
  glyph: GlyphData | null
) => {
  const { activeMasterId, editLocation, fontData, selectedLayerId } = state
  if (isInterpolatedEditLocation(fontData, editLocation)) return null
  const sourceId = findSourceIdAtLocation(
    fontData,
    editLocation,
    activeMasterId
  )
  const layer = getShownLayer(glyph, selectedLayerId, sourceId)
  if (!layer) return sourceId
  return (layer.type ?? 'master') === 'master'
    ? (sourceId ?? layer.id)
    : (layer.associatedMasterId ?? layer.id)
}

export const listNumberedComments = (
  glyph: Pick<GlyphData, 'comments'>,
  sources: FontData['sources'],
  shownMasterId: string | null
): NumberedComment[] =>
  listCommentsByAge(glyph).map((comment, index) => {
    const source = sources?.[comment.masterId]
    return {
      comment,
      number: index + 1,
      masterName:
        source && comment.masterId !== shownMasterId
          ? source.name || source.id
          : null,
    }
  })

// The place is left out: the text stays when a better one is picked.
export const commentDraftKey = (
  { glyphId, commentId }: OpenComment,
  editingId = ''
) => JSON.stringify([glyphId, commentId ?? null, editingId])

// The name that was typed and not used yet.
export const NAME_DRAFT_KEY = 'name'

export const clipText = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, length)}…` : text

export const getCommentAuthorName = ({ author, login }: GlyphCommentReply) => {
  const name = author || login
  return name ? clipText(name, 60) : null
}
