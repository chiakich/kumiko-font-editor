import { Button, Grid, IconButton, Stack, Text } from '@chakra-ui/react'
import {
  AlignBottomBox,
  AlignHorizontalCenters,
  AlignLeftBox,
  AlignRightBox,
  AlignTopBox,
  AlignVerticalCenters,
} from 'iconoir-react'
import { useTranslation } from 'react-i18next'
import { Tooltip } from '@/components/ui/tooltip'
import {
  alignBlocks,
  canAlign,
  canCenter,
  centerBlocks,
  type BlockSelection,
} from '@/features/common/transform/utils/contourBlocks'
import type {
  AlignTarget,
  NodePositionUpdate,
} from '@/features/common/transform/utils/transformGeometry'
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
  const isEmpty = selection.blocks.length + selection.points.length === 0

  const center = (axis: 'x' | 'y') => {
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
  }

  return (
    <Stack gap={2}>
      <Text fontSize="xs" color="mutedForeground" fontFamily="mono">
        {t('editor.align')}
      </Text>
      <Grid templateColumns="repeat(3, minmax(0, 1fr))" gap={2}>
        {alignButtons.map(({ icon: Icon, label, target }) => (
          <Tooltip key={target} content={t(label)}>
            <IconButton
              aria-label={t(label)}
              size="sm"
              variant="outline"
              disabled={!canAlign(selection)}
              onClick={() => onMove(alignBlocks(selection, target))}
            >
              <Icon width={16} height={16} />
            </IconButton>
          </Tooltip>
        ))}
      </Grid>
      {!isEmpty && !canAlign(selection) ? (
        <Text fontSize="xs" opacity={0.75}>
          {t('editor.alignNeedsMore')}
        </Text>
      ) : null}
      <Grid templateColumns="repeat(2, minmax(0, 1fr))" gap={2}>
        {(['x', 'y'] as const).map((axis) => (
          <Button
            key={axis}
            size="sm"
            variant="outline"
            px={2}
            disabled={!canCenter(selection)}
            onClick={() => center(axis)}
          >
            {t(axis === 'x' ? 'editor.centerInWidth' : 'editor.centerInHeight')}
          </Button>
        ))}
      </Grid>
      {selection.points.length > 0 ? (
        <Text fontSize="xs" opacity={0.75}>
          {t('editor.centerNeedsWhole')}
        </Text>
      ) : null}
    </Stack>
  )
}
