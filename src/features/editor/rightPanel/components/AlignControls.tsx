import { Button, Grid, IconButton, Stack, Text } from '@chakra-ui/react'
import {
  AlignBottomBox,
  AlignHorizontalCenters,
  AlignLeftBox,
  AlignRightBox,
  AlignTopBox,
  AlignVerticalCenters,
} from 'iconoir-react'
import { memo, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip } from '@/components/ui/tooltip'
import {
  alignBlocks,
  canAlign,
  canCenter,
  centerBlocks,
  spaceBlocks,
  type BlockSelection,
  type BlockSpacing,
} from '@/features/common/transform/utils/contourBlocks'
import type {
  AlignTarget,
  NodePositionUpdate,
} from '@/features/common/transform/utils/transformGeometry'
import { Section } from '@/features/common/section/Section'
import { useStableCallback } from '@/hooks/useStableCallback'
import { getFontVerticalBox } from '@/lib/components/componentAssembly'
import { useStore } from '@/store'

interface AlignControlsProps {
  selection: BlockSelection
  advance: number
  onMove: (updates: NodePositionUpdate[]) => void
}

const alignButtons: Array<{
  icon: typeof AlignLeftBox
  label: string
  target: AlignTarget
}> = [
  { icon: AlignLeftBox, label: 'editor.alignLeft', target: 'left' },
  {
    icon: AlignHorizontalCenters,
    label: 'editor.alignCenterX',
    target: 'centerX',
  },
  { icon: AlignRightBox, label: 'editor.alignRight', target: 'right' },
  { icon: AlignTopBox, label: 'editor.alignTop', target: 'top' },
  {
    icon: AlignVerticalCenters,
    label: 'editor.alignMiddleY',
    target: 'middleY',
  },
  { icon: AlignBottomBox, label: 'editor.alignBottom', target: 'bottom' },
]

const findNote = (
  selection: BlockSelection,
  { x, y }: Record<'x' | 'y', BlockSpacing>
) => {
  const { blocks, points } = selection
  const count = blocks.length + points.length
  if (count === 0) return null
  if (points.length > 0) {
    return count > 1 ? 'editor.alignNeedsWhole' : 'editor.alignNeedsMore'
  }
  if (!y.blocker && y.updates.length === 0) {
    return y.isEven ? 'editor.spacingIsEvenY' : 'editor.spacingIsSettledY'
  }
  if (!x.blocker && x.updates.length === 0) {
    return x.isEven ? 'editor.spacingIsEvenX' : 'editor.spacingIsSettledX'
  }
  if (x.updates || y.updates) return null
  // A line of two points can be aligned by itself.
  if (count === 1 && !canAlign(selection)) return 'editor.alignSingleContour'
  if (count < 3) return 'editor.spacingNeedsThree'
  const blockers = [x.blocker, y.blocker]
  if (blockers.includes('crowded')) return 'editor.spacingCrowded'
  return blockers.includes('joined')
    ? 'editor.spacingJoined'
    : 'editor.spacingUnordered'
}

export function AlignControls({
  selection,
  advance,
  onMove,
}: AlignControlsProps) {
  const { t } = useTranslation()
  const unitsPerEm = useStore((state) => state.fontData?.unitsPerEm)
  const lineMetrics = useStore(
    (state) => state.fontData?.lineMetricsHorizontalLayout
  )
  const spacing = useMemo(
    () => ({ x: spaceBlocks(selection, 'x'), y: spaceBlocks(selection, 'y') }),
    [selection]
  )
  const note = findNote(selection, spacing)

  const align = useStableCallback((target: AlignTarget) =>
    onMove(alignBlocks(selection, target))
  )
  const space = useStableCallback((axis: 'x' | 'y') =>
    onMove(spacing[axis].updates ?? [])
  )
  const center = useStableCallback((axis: 'x' | 'y') => {
    const { top, bottom } = getFontVerticalBox({
      unitsPerEm: unitsPerEm ?? 1000,
      lineMetricsHorizontalLayout: lineMetrics,
    })
    onMove(
      centerBlocks(
        selection,
        axis,
        axis === 'x' ? advance / 2 : (top + bottom) / 2
      )
    )
  })

  return (
    <Section title={t('editor.align')}>
      <Stack gap={2}>
        <AlignButtons
          canAlign={canAlign(selection)}
          canCenter={canCenter(selection)}
          canSpaceX={spacing.x.updates !== null}
          canSpaceY={spacing.y.updates !== null}
          onAlign={align}
          onCenter={center}
          onSpace={space}
        />
        {note ? (
          <Text fontSize="xs" opacity={0.75}>
            {t(note)}
          </Text>
        ) : null}
      </Stack>
    </Section>
  )
}

// Much to draw, and the same while the selection moves.
const AlignButtons = memo(function AlignButtons({
  canAlign,
  canCenter,
  canSpaceX,
  canSpaceY,
  onAlign,
  onCenter,
  onSpace,
}: {
  canAlign: boolean
  canCenter: boolean
  canSpaceX: boolean
  canSpaceY: boolean
  onAlign: (target: AlignTarget) => void
  onCenter: (axis: 'x' | 'y') => void
  onSpace: (axis: 'x' | 'y') => void
}) {
  const { t } = useTranslation()
  return (
    <>
      <Grid templateColumns="repeat(6, minmax(0, 1fr))" gap={1}>
        {alignButtons.map(({ icon: Icon, label, target }) => (
          <Tooltip key={target} content={t(label)}>
            <IconButton
              aria-label={t(label)}
              size="sm"
              variant="outline"
              disabled={!canAlign}
              onClick={() => onAlign(target)}
            >
              <Icon width={16} height={16} />
            </IconButton>
          </Tooltip>
        ))}
      </Grid>
      <Grid templateColumns="repeat(2, minmax(0, 1fr))" gap={2}>
        {(['y', 'x'] as const).map((axis) => (
          <Tooltip
            key={axis}
            content={t('editor.spaceEvenlyHint')}
            // The note below says why, and must not be covered.
            disabled={axis === 'y' ? !canSpaceY : !canSpaceX}
          >
            <Button
              size="sm"
              variant="outline"
              px={2}
              disabled={axis === 'y' ? !canSpaceY : !canSpaceX}
              onClick={() => onSpace(axis)}
            >
              {t(axis === 'y' ? 'editor.spaceEvenlyY' : 'editor.spaceEvenlyX')}
            </Button>
          </Tooltip>
        ))}
      </Grid>
      <Grid templateColumns="repeat(2, minmax(0, 1fr))" gap={2}>
        {(['x', 'y'] as const).map((axis) => (
          <Button
            key={axis}
            size="sm"
            variant="outline"
            px={2}
            disabled={!canCenter}
            onClick={() => onCenter(axis)}
          >
            {t(axis === 'x' ? 'editor.centerInWidth' : 'editor.centerInHeight')}
          </Button>
        ))}
      </Grid>
    </>
  )
})
