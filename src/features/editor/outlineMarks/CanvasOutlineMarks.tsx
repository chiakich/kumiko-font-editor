import { Box } from '@chakra-ui/react'
import {
  placeCommentBox,
  toCanvasPoint,
} from '@/features/editor/comments/commentPlaces'
import { TAG_SIZE } from '@/features/editor/outlineMarks/markPlaces'
import { OutlineMarkBox } from '@/features/editor/outlineMarks/OutlineMarkBox'
import { useInsets } from '@/features/editor/windows/freeArea'
import type { useCanvasOutlineMarks } from '@/features/editor/outlineMarks/useCanvasOutlineMarks'

const COLOR = '#d92d20'
const OPENED_COLOR = '#b54708'

export function CanvasOutlineMarks({
  glyphId,
  marks,
  openedMark,
  isFromList,
  view,
}: ReturnType<typeof useCanvasOutlineMarks>) {
  const insets = useInsets(view.size)
  if (marks.length === 0) return null
  const trace = openedMark?.fault.trace ?? []

  return (
    <>
      <Box
        asChild
        position="absolute"
        inset={0}
        w="100%"
        h="100%"
        overflow="hidden"
        pointerEvents="none"
      >
        <svg aria-hidden="true">
          {trace.length > 0 ? (
            <polyline
              points={trace
                .map((point) => toCanvasPoint(point, view))
                .map(({ x, y }) => `${x},${y}`)
                .join(' ')}
              fill="none"
              stroke={OPENED_COLOR}
              strokeWidth={3}
              strokeDasharray="6 4"
            />
          ) : null}
          {marks.map(({ fault, point, tag, isOpen }) => (
            <g
              key={fault.id}
              data-outline-mark={fault.kind}
              stroke={isOpen ? OPENED_COLOR : COLOR}
            >
              <circle
                cx={point.x}
                cy={point.y}
                r={7}
                fill="none"
                strokeWidth={1.5}
              />
              <circle
                cx={tag.x}
                cy={tag.y}
                r={TAG_SIZE / 2}
                fill={isOpen ? OPENED_COLOR : COLOR}
                stroke="white"
              />
              <text
                x={tag.x}
                y={tag.y}
                dy="0.36em"
                textAnchor="middle"
                fill="white"
                stroke="none"
                fontSize={12}
                fontWeight={800}
              >
                !
              </text>
            </g>
          ))}
        </svg>
      </Box>
      {openedMark && glyphId ? (
        <OutlineMarkBox
          key={openedMark.fault.id}
          glyphId={glyphId}
          fault={openedMark.fault}
          isFromList={isFromList}
          place={placeCommentBox(openedMark.tag, view.size, insets)}
        />
      ) : null}
    </>
  )
}
