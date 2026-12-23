import {
  Box,
  Button,
  CloseButton,
  HStack,
  IconButton,
  Stack,
  Text,
} from '@chakra-ui/react'
import { Check, EditPencil, Trash, Undo } from 'iconoir-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { GlyphCommentReply } from '@/domain'
import type { placeCommentBox } from '@/features/editor/comments/commentPlaces'
import { CommentForm } from '@/features/editor/comments/CommentForm'
import { isComposing } from '@/features/editor/comments/isComposing'
import { formatCommentTime } from '@/features/editor/comments/commentTime'
import {
  clipText,
  commentDraftKey,
  getCommentAuthorName,
  NAME_DRAFT_KEY,
  type NumberedComment,
} from '@/features/editor/comments/shownComments'
import { useCommentAuthor } from '@/features/editor/comments/useCommentAuthor'
import { MAX_COMMENT_LENGTH } from '@/lib/glyph/glyphComments'
import { useStore, type OpenComment } from '@/store'

const MAX_SHOWN_REPLIES = 100

interface CommentItemProps {
  item: GlyphCommentReply
  editKey: string
  isOwn: boolean
  onDelete: () => void
  onEdit: (text: string) => void
}

function CommentItem({
  item,
  editKey,
  isOwn,
  onDelete,
  onEdit,
}: CommentItemProps) {
  const { t, i18n } = useTranslation()
  const [isEditing, setIsEditing] = useState(false)
  const setDraft = useStore((state) => state.setCommentDraft)
  const time = formatCommentTime(item.created, i18n.language)
  const stopEditing = () => {
    setDraft(editKey, null)
    setIsEditing(false)
  }

  return (
    <Box data-comment-item={item.id}>
      <HStack gap={1} minH={6}>
        <Text fontSize="xs" flex="1" minW={0} color="mutedForeground">
          <Text as="span" fontWeight="800" color="foreground">
            {getCommentAuthorName(item) ?? t('editor.comments.unknownAuthor')}
          </Text>
          {time ? ` · ${time}` : null}
          {item.edited ? ` · ${t('editor.comments.edited')}` : null}
        </Text>
        {isOwn && !isEditing ? (
          <HStack gap={0} flexShrink={0}>
            <IconButton
              size="2xs"
              variant="ghost"
              aria-label={t('editor.comments.edit')}
              onClick={() => setIsEditing(true)}
            >
              <EditPencil width={14} height={14} />
            </IconButton>
            <IconButton
              size="2xs"
              variant="ghost"
              aria-label={t('editor.comments.delete')}
              onClick={onDelete}
            >
              <Trash width={14} height={14} />
            </IconButton>
          </HStack>
        ) : null}
      </HStack>
      {isEditing ? (
        <CommentForm
          draftKey={editKey}
          initialText={item.text}
          label={t('editor.comments.edit')}
          sendLabel={t('editor.comments.save')}
          autoFocus
          onSend={(text) => {
            onEdit(text)
            stopEditing()
          }}
          onCancel={stopEditing}
        />
      ) : (
        <Text
          fontSize="sm"
          whiteSpace="pre-wrap"
          overflowWrap="anywhere"
          userSelect="text"
        >
          {clipText(item.text, MAX_COMMENT_LENGTH)}
        </Text>
      )}
    </Box>
  )
}

interface CommentBoxProps {
  opened: OpenComment
  item: NumberedComment | null
  place: ReturnType<typeof placeCommentBox>
}

export function CommentBox({ opened, item, place }: CommentBoxProps) {
  const { t } = useTranslation()
  const { glyphId } = opened
  const comment = item?.comment
  const { author, isOwn } = useCommentAuthor()
  const openComment = useStore((state) => state.openComment)
  const addComment = useStore((state) => state.addComment)
  const addCommentReply = useStore((state) => state.addCommentReply)
  const editCommentText = useStore((state) => state.editCommentText)
  const setCommentDone = useStore((state) => state.setCommentDone)
  const deleteComment = useStore((state) => state.deleteComment)
  const deleteCommentReply = useStore((state) => state.deleteCommentReply)
  const setDraft = useStore((state) => state.setCommentDraft)
  const boxRef = useRef<HTMLDivElement>(null)
  const draftKey = commentDraftKey(opened)
  const close = () => openComment(null)

  const isFromList = opened.from === 'list'
  useLayoutEffect(() => {
    const box = boxRef.current
    const opener = document.activeElement
    if (isFromList) box?.focus()
    return () => {
      if (
        opener instanceof HTMLElement &&
        box?.contains(document.activeElement)
      ) {
        opener.focus()
      }
    }
  }, [isFromList])

  // A click on a pin leaves the focus on the page, for the shortcuts.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && document.activeElement === document.body) {
        openComment(null)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [openComment])

  const finish = () => {
    if (!comment) return
    const { commentDrafts, setCommentName } = useStore.getState()
    const reply = commentDrafts[draftKey]?.trim()
    const name = commentDrafts[NAME_DRAFT_KEY]?.trim()
    const by = author ?? (name ? { author: name } : null)
    if (reply && !by) {
      boxRef.current?.querySelector('input')?.focus()
      return
    }
    if (!author && name) {
      setCommentName(name)
      setDraft(NAME_DRAFT_KEY, null)
    }
    setDraft(draftKey, null)
    setCommentDone(glyphId, comment.id, true, by, reply)
    close()
  }

  const title = item
    ? t('editor.comments.number', { number: item.number })
    : t('editor.comments.newComment')
  const doneBy = comment?.doneBy
    ? t('editor.comments.doneBy', { name: clipText(comment.doneBy, 60) })
    : t('editor.comments.isDone')
  const replies = comment?.replies?.slice(-MAX_SHOWN_REPLIES) ?? []

  return (
    <Box
      ref={boxRef}
      role="dialog"
      aria-label={title}
      tabIndex={-1}
      position="absolute"
      {...place}
      zIndex={15}
      p={3}
      overflowY="auto"
      overscrollBehavior="contain"
      bg="card"
      color="foreground"
      border="1px solid"
      borderColor="controlBorder"
      borderRadius="sm"
      boxShadow="0 10px 30px rgba(15, 23, 42, 0.18)"
      outline="none"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !isComposing(event)) {
          event.stopPropagation()
          close()
        }
      }}
    >
      <HStack gap={1} mb={comment ? 1 : 2}>
        <Text flex="1" minW={0} fontSize="xs" fontWeight="800" lineClamp={1}>
          {title}
          {item?.masterName ? (
            <Text as="span" fontWeight="400" color="mutedForeground">
              {` · ${t('editor.comments.onMaster', { name: item.masterName })}`}
            </Text>
          ) : null}
        </Text>
        {comment && !comment.done ? (
          <Button size="xs" variant="outline" onClick={finish}>
            <Check width={14} height={14} aria-hidden="true" />
            {t('editor.comments.done')}
          </Button>
        ) : null}
        <CloseButton size="xs" aria-label={t('common.close')} onClick={close} />
      </HStack>
      {comment ? (
        <Stack gap={2}>
          <CommentItem
            item={comment}
            editKey={commentDraftKey(opened, comment.id)}
            isOwn={isOwn(comment)}
            onDelete={() => {
              deleteComment(glyphId, comment.id)
              close()
            }}
            onEdit={(text) =>
              editCommentText(glyphId, comment.id, comment.id, text)
            }
          />
          {replies.map((reply) => (
            <Box
              key={reply.id}
              pl={2}
              borderLeft="2px solid"
              borderColor="muted"
            >
              <CommentItem
                item={reply}
                editKey={commentDraftKey(opened, reply.id)}
                isOwn={isOwn(reply)}
                onDelete={() =>
                  deleteCommentReply(glyphId, comment.id, reply.id)
                }
                onEdit={(text) =>
                  editCommentText(glyphId, comment.id, reply.id, text)
                }
              />
            </Box>
          ))}
          {comment.done ? (
            <HStack justify="space-between" gap={2}>
              <Text fontSize="xs" color="mutedForeground" minW={0}>
                {doneBy}
              </Text>
              <Button
                size="xs"
                variant="outline"
                flexShrink={0}
                onClick={() =>
                  setCommentDone(glyphId, comment.id, false, author)
                }
              >
                <Undo width={14} height={14} aria-hidden="true" />
                {t('editor.comments.reopen')}
              </Button>
            </HStack>
          ) : (
            <CommentForm
              draftKey={draftKey}
              label={t('editor.comments.reply')}
              sendLabel={t('editor.comments.send')}
              onSend={(text, by) =>
                addCommentReply(glyphId, comment.id, text, by)
              }
            />
          )}
        </Stack>
      ) : (
        <CommentForm
          draftKey={draftKey}
          label={t('editor.comments.write')}
          sendLabel={t('editor.comments.send')}
          autoFocus
          onSend={(text, by) => {
            if (opened.place) addComment(glyphId, opened.place, text, by)
            close()
          }}
        >
          <Text fontSize="xs" color="mutedForeground">
            {t('editor.comments.travels')}
          </Text>
        </CommentForm>
      )}
    </Box>
  )
}
