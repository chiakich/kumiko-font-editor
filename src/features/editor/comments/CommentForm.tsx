import { Button, HStack, Input, Stack, Text, Textarea } from '@chakra-ui/react'
import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { isComposing } from '@/features/editor/comments/isComposing'
import { NAME_DRAFT_KEY } from '@/features/editor/comments/shownComments'
import { useCommentAuthor } from '@/features/editor/comments/useCommentAuthor'
import { MAX_COMMENT_LENGTH } from '@/lib/glyph/glyphComments'
import { useStore, type CommentAuthor } from '@/store'

interface CommentFormProps {
  draftKey: string
  initialText?: string
  label: string
  sendLabel: string
  autoFocus?: boolean
  children?: ReactNode
  onSend: (text: string, author: CommentAuthor) => void
  onCancel?: () => void
}

export function CommentForm({
  draftKey,
  initialText = '',
  label,
  sendLabel,
  autoFocus = false,
  children,
  onSend,
  onCancel,
}: CommentFormProps) {
  const { t } = useTranslation()
  const { author, isSignedIn } = useCommentAuthor()
  const text = useStore((state) => state.commentDrafts[draftKey] ?? initialText)
  const setDraft = useStore((state) => state.setCommentDraft)
  const setCommentName = useStore((state) => state.setCommentName)
  const name = useStore((state) => state.commentDrafts[NAME_DRAFT_KEY] ?? '')
  const setName = (value: string) => setDraft(NAME_DRAFT_KEY, value)
  const [isRenaming, setIsRenaming] = useState(author === null)
  const textRef = useRef<HTMLTextAreaElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const asksName = !isSignedIn && (isRenaming || author === null)
  const typedName = name.trim()

  const send = () => {
    const signer = asksName && typedName ? { author: typedName } : author
    if (!signer) {
      nameRef.current?.focus()
      return
    }
    if (!text.trim()) {
      textRef.current?.focus()
      return
    }
    if (asksName && typedName) {
      setCommentName(typedName)
      setDraft(NAME_DRAFT_KEY, null)
    }
    setIsRenaming(false)
    setDraft(draftKey, null)
    onSend(text, signer)
  }

  return (
    <Stack gap={2}>
      {asksName ? (
        <Input
          ref={nameRef}
          size="sm"
          maxLength={60}
          value={name}
          placeholder={t('editor.comments.yourName')}
          aria-label={t('editor.comments.yourName')}
          autoFocus={autoFocus || author !== null}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !isComposing(event)) {
              event.preventDefault()
              textRef.current?.focus()
            }
          }}
        />
      ) : null}
      <Textarea
        ref={textRef}
        size="sm"
        autoresize
        rows={2}
        maxH="160px"
        maxLength={MAX_COMMENT_LENGTH}
        value={text}
        placeholder={label}
        aria-label={label}
        autoFocus={autoFocus && !asksName}
        onChange={(event) => setDraft(draftKey, event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !isComposing(event)) {
            event.preventDefault()
            send()
          }
        }}
      />
      <HStack justify="space-between" gap={2}>
        {author && !isSignedIn && !asksName ? (
          <Button
            size="xs"
            variant="ghost"
            px={0}
            minW={0}
            flexShrink={1}
            color="mutedForeground"
            fontWeight="400"
            aria-label={t('editor.comments.changeName', {
              name: author.author,
            })}
            onClick={() => {
              setName(author.author)
              setIsRenaming(true)
            }}
          >
            <Text as="span" lineClamp={1}>
              {t('editor.comments.signedAs', { name: author.author })}
            </Text>
          </Button>
        ) : (
          <span />
        )}
        <HStack gap={1} flexShrink={0}>
          {onCancel ? (
            <Button size="xs" variant="ghost" onClick={onCancel}>
              {t('editor.comments.cancel')}
            </Button>
          ) : null}
          <Button size="xs" onClick={send}>
            {sendLabel}
          </Button>
        </HStack>
      </HStack>
      {children}
    </Stack>
  )
}
