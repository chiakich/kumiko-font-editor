import { IconButton } from '@chakra-ui/react'
import { Plus, Xmark } from 'iconoir-react'
import { useTranslation } from 'react-i18next'
import { Tooltip } from '@/components/ui/tooltip'
import type { GlyphData } from '@/domain'
import { CommentsCard } from '@/features/editor/comments/CommentsCard'
import {
  getCommentMasterId,
  listNumberedComments,
} from '@/features/editor/comments/shownComments'
import { useCanvasCommands } from '@/features/editor/windows/canvasCommands'
import { FoldedRow, type RowState } from '@/features/editor/windows/FoldedRow'
import { leaveSheets } from '@/features/editor/windows/windowStore'
import { useStore } from '@/store'

const useCommentState = (glyph: GlyphData): RowState => {
  const { t } = useTranslation()
  const sources = useStore((state) => state.fontData?.sources)
  const masterId = useStore((state) => getCommentMasterId(state, glyph))
  const all = listNumberedComments(glyph, sources, masterId)
  const open = all.filter(({ comment }) => !comment.done).length
  if (open > 0) {
    return {
      text: t('editor.windows.openComments', { count: open }),
      tone: 'warning',
    }
  }
  return {
    text: t(all.length > 0 ? 'editor.comments.allDone' : 'editor.windows.none'),
  }
}

function AddCommentButton() {
  const { t } = useTranslation()
  const toggle = useCanvasCommands((state) => state.toggleCommentPlacing)
  const isPlacing = useCanvasCommands((state) => state.isPlacingComment)
  if (!toggle) return null
  const label = t(
    isPlacing ? 'editor.comments.cancelAdding' : 'editor.comments.add'
  )
  const Icon = isPlacing ? Xmark : Plus
  return (
    <Tooltip content={label}>
      <IconButton
        size="xs"
        boxSize={{ base: 11, lg: 6 }}
        variant={isPlacing ? 'solid' : 'outline'}
        aria-label={label}
        aria-pressed={isPlacing}
        onClick={() => {
          toggle()
          leaveSheets()
        }}
      >
        <Icon width={14} height={14} aria-hidden="true" />
      </IconButton>
    </Tooltip>
  )
}

export function CommentsRow({ glyph }: { glyph: GlyphData }) {
  const { t } = useTranslation()
  return (
    <FoldedRow
      id="comments"
      label={t('editor.comments.title')}
      state={useCommentState(glyph)}
      action={<AddCommentButton />}
    >
      <CommentsCard glyph={glyph} />
    </FoldedRow>
  )
}
