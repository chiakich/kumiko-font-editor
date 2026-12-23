import { Box, Button, HStack, Heading, Stack, Text } from '@chakra-ui/react'
import { useTranslation } from 'react-i18next'
import type { GlyphData } from '@/domain'
import { formatCommentTime } from '@/features/editor/comments/commentTime'
import {
  clipText,
  getCommentAuthorName,
  getCommentMasterId,
  listNumberedComments,
  MAX_SHOWN_COMMENTS,
} from '@/features/editor/comments/shownComments'
import { useStore } from '@/store'

export function CommentsCard({ glyph }: { glyph: GlyphData }) {
  const { t, i18n } = useTranslation()
  const sources = useStore((state) => state.fontData?.sources)
  const masterId = useStore((state) => getCommentMasterId(state, glyph))
  const showDone = useStore((state) => state.showDoneComments)
  const setShowDone = useStore((state) => state.setShowDoneComments)
  const openedId = useStore((state) => state.openedComment?.commentId)
  const openComment = useStore((state) => state.openComment)

  const all = listNumberedComments(glyph, sources, masterId)
  if (all.length === 0) return null
  const open = all.filter(({ comment }) => !comment.done)
  const done = all.filter(({ comment }) => comment.done)
  const shown = [...open, ...(showDone ? done : [])].slice(
    0,
    MAX_SHOWN_COMMENTS
  )

  return (
    <Box p={4} bg="card" borderRadius="sm" data-comments-card>
      <HStack justify="space-between" mb={2} minH={6}>
        <Heading size="sm" textTransform="uppercase" color="foreground">
          {t('editor.comments.title')}
        </Heading>
        {done.length > 0 ? (
          <Button
            size="xs"
            variant="ghost"
            aria-pressed={showDone}
            onClick={() => setShowDone(!showDone)}
          >
            {showDone
              ? t('editor.comments.hideDone')
              : t('editor.comments.showDone', { count: done.length })}
          </Button>
        ) : null}
      </HStack>
      {open.length === 0 ? (
        <Text fontSize="sm" color="mutedForeground">
          {t('editor.comments.allDone')}
        </Text>
      ) : null}
      <Stack gap={1} mx={-2}>
        {shown.map(({ comment, masterName, number }) => (
          <Box
            key={comment.id}
            w="100%"
            px={2}
            py={1.5}
            borderRadius="sm"
            textAlign="left"
            cursor="pointer"
            bg={comment.id === openedId ? 'muted' : undefined}
            opacity={comment.done ? 0.6 : 1}
            _hover={{ bg: 'muted' }}
            asChild
          >
            <button
              type="button"
              onClick={() =>
                openComment({
                  glyphId: glyph.id,
                  commentId: comment.id,
                  from: 'list',
                })
              }
            >
              <Text
                as="span"
                display="block"
                fontSize="sm"
                lineClamp={2}
                overflowWrap="anywhere"
              >
                <Text as="span" fontWeight="800">
                  {comment.done ? '✓ ' : `${number}. `}
                </Text>
                {clipText(comment.text, 200)}
              </Text>
              <Text
                as="span"
                display="block"
                fontSize="xs"
                color="mutedForeground"
              >
                {[
                  getCommentAuthorName(comment) ??
                    t('editor.comments.unknownAuthor'),
                  formatCommentTime(comment.created, i18n.language),
                  masterName &&
                    t('editor.comments.onMaster', { name: masterName }),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </button>
          </Box>
        ))}
      </Stack>
    </Box>
  )
}
