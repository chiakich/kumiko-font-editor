import { Box } from '@chakra-ui/react'
import { useTranslation } from 'react-i18next'
import { CommentBox } from '@/features/editor/comments/CommentBox'
import {
  PIN_SIZE,
  placeCommentBox,
  type Point,
} from '@/features/editor/comments/commentPlaces'
import { commentDraftKey } from '@/features/editor/comments/shownComments'
import { useInsets } from '@/features/editor/windows/freeArea'
import type { useCanvasComments } from '@/features/editor/comments/useCanvasComments'

function CommentPin({
  point,
  label,
  isOpen,
  isFaint,
}: {
  point: Point
  label: string
  isOpen: boolean
  isFaint: boolean
}) {
  return (
    <Box
      data-comment-pin={label}
      position="absolute"
      left={0}
      top={0}
      minW={`${PIN_SIZE}px`}
      h={`${PIN_SIZE}px`}
      px="5px"
      textAlign="center"
      fontSize="11px"
      fontWeight="800"
      lineHeight={`${PIN_SIZE - 2}px`}
      border="1px solid"
      borderColor={isOpen ? 'black' : 'white'}
      // Points under it stay visible.
      bg={isOpen ? 'yellow.400' : 'rgba(8, 11, 13, 0.72)'}
      color={isOpen ? 'black' : 'white'}
      opacity={isFaint && !isOpen ? 0.45 : 1}
      pointerEvents="none"
      style={{
        borderRadius: '11px 11px 11px 2px',
        transform: `translate(${point.x}px, ${point.y - PIN_SIZE}px)`,
      }}
    >
      {label}
    </Box>
  )
}

export function CanvasComments({
  pins,
  opened,
  openedItem,
  openedPoint,
  canvasSize,
  isPlacing,
}: ReturnType<typeof useCanvasComments>) {
  const { t } = useTranslation()
  const isNew = Boolean(opened?.place)
  const insets = useInsets(canvasSize)

  return (
    <>
      <Box
        position="absolute"
        inset={0}
        overflow="hidden"
        pointerEvents="none"
        aria-hidden="true"
      >
        {pins.map(({ comment, masterName, number, point }) => (
          <CommentPin
            key={comment.id}
            point={point}
            label={comment.done ? '✓' : String(number)}
            isOpen={comment.id === openedItem?.comment.id}
            isFaint={masterName !== null || Boolean(comment.done)}
          />
        ))}
        {isNew && openedPoint ? (
          <CommentPin point={openedPoint} label="+" isOpen isFaint={false} />
        ) : null}
      </Box>
      {isPlacing ? (
        <Box
          role="status"
          position="absolute"
          top={{ base: '64px', lg: '76px' }}
          left="50%"
          transform="translateX(-50%)"
          className="corner-round"
          px={4}
          py={1.5}
          borderRadius="full"
          bg="rgba(8, 11, 13, 0.9)"
          color="white"
          fontSize="sm"
          whiteSpace="nowrap"
          pointerEvents="none"
        >
          {t('editor.comments.pickPlace')}
        </Box>
      ) : null}
      {opened && openedPoint ? (
        <CommentBox
          key={commentDraftKey(opened)}
          opened={opened}
          item={openedItem}
          place={placeCommentBox(openedPoint, canvasSize, insets)}
        />
      ) : null}
    </>
  )
}
