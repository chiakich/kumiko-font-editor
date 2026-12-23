import type { StateCreator } from 'zustand'
import { generateId, type GlyphComment, type GlyphCommentReply } from '@/domain'
import { cleanCommentText } from '@/lib/glyph/glyphComments'
import { saveCommentName } from '@/lib/preferences/appPreferences'
import { markGlyphDirty } from '@/store/dirtyState'
import type {
  CommentAuthor,
  CommentPlace,
  GlobalState,
  OpenComment,
} from '@/store/types'

type ImmerSet = Parameters<
  StateCreator<GlobalState, [['zustand/immer', never]], []>
>[0]

const MAX_NAME_LENGTH = 60

// Cut before it is cleaned, as that can leave half a character.
const cleanName = (name: string) =>
  cleanCommentText(
    name.replace(/\s+/g, ' ').trimStart().slice(0, MAX_NAME_LENGTH)
  )

const now = () => new Date().toISOString()

const newItem = (text: string, { author, login }: CommentAuthor) => ({
  id: generateId('c'),
  text,
  author: cleanName(author),
  ...(login ? { login } : {}),
  created: now(),
})

const findComment = (state: GlobalState, glyphId: string, id: string) =>
  state.fontData?.glyphs[glyphId]?.comments?.find((item) => item.id === id)

export const buildCommentActions = (set: ImmerSet) => {
  const change = (
    glyphId: string,
    commentId: string,
    edit: (comment: GlyphComment) => boolean
  ) =>
    set((state) => {
      const comment = findComment(state, glyphId, commentId)
      if (comment && edit(comment)) markGlyphDirty(state, glyphId)
    })

  return {
    openComment: (comment: OpenComment | null) =>
      set((state) => {
        state.openedComment = comment
      }),

    setCommentDraft: (key: string, text: string | null) =>
      set((state) => {
        if (text === null) delete state.commentDrafts[key]
        else state.commentDrafts[key] = text
      }),

    setShowDoneComments: (isShown: boolean) =>
      set((state) => {
        state.showDoneComments = isShown
      }),

    setCommentName: (name: string) => {
      const clean = cleanName(name)
      if (!clean) return
      saveCommentName(clean)
      set((state) => {
        state.commentName = clean
      })
    },

    addComment: (
      glyphId: string,
      { x, y, masterId }: CommentPlace,
      text: string,
      author: CommentAuthor
    ) =>
      set((state) => {
        const glyph = state.fontData?.glyphs[glyphId]
        const clean = cleanCommentText(text)
        if (!glyph || !clean) return
        const { id, ...rest } = newItem(clean, author)
        const place = { x: Math.round(x), y: Math.round(y) }
        glyph.comments = [
          ...(glyph.comments ?? []),
          { id, ...place, ...rest, masterId },
        ]
        markGlyphDirty(state, glyphId)
      }),

    addCommentReply: (
      glyphId: string,
      commentId: string,
      text: string,
      author: CommentAuthor
    ) =>
      change(glyphId, commentId, (comment) => {
        const clean = cleanCommentText(text)
        if (!clean) return false
        comment.replies = [...(comment.replies ?? []), newItem(clean, author)]
        return true
      }),

    // The id is of the comment itself or of one of its replies.
    editCommentText: (
      glyphId: string,
      commentId: string,
      id: string,
      text: string
    ) =>
      change(glyphId, commentId, (comment) => {
        const clean = cleanCommentText(text)
        const item: GlyphCommentReply | undefined =
          id === commentId
            ? comment
            : comment.replies?.find((reply) => reply.id === id)
        if (!item || !clean || item.text === clean) return false
        Object.assign(item, { text: clean, edited: now() })
        return true
      }),

    setCommentDone: (
      glyphId: string,
      commentId: string,
      done: boolean,
      by: CommentAuthor | null,
      reply = ''
    ) =>
      change(glyphId, commentId, (comment) => {
        if (Boolean(comment.done) === done) return false
        const text = cleanCommentText(reply)
        if (text && by) {
          comment.replies = [...(comment.replies ?? []), newItem(text, by)]
        }
        Object.assign(comment, { done, doneAt: now() })
        if (by) comment.doneBy = cleanName(by.author)
        else delete comment.doneBy
        return true
      }),

    deleteCommentReply: (glyphId: string, commentId: string, id: string) =>
      change(glyphId, commentId, (comment) => {
        const rest = comment.replies?.filter((reply) => reply.id !== id) ?? []
        if (rest.length === (comment.replies?.length ?? 0)) return false
        if (rest.length > 0) comment.replies = rest
        else delete comment.replies
        return true
      }),

    deleteComment: (glyphId: string, commentId: string) =>
      set((state) => {
        const glyph = state.fontData?.glyphs[glyphId]
        if (!glyph || !findComment(state, glyphId, commentId)) return
        const rest = glyph.comments!.filter(({ id }) => id !== commentId)
        glyph.comments = rest.length > 0 ? rest : undefined
        markGlyphDirty(state, glyphId)
      }),
  }
}
