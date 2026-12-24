import { Box, Flex, HStack, Text } from '@chakra-ui/react'
import { memo, useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { BAR_RADIUS, ROUND_CONTROLS } from '@/features/common/capsule'
import { Switch } from '@/components/ui/switch'
import { Tooltip } from '@/components/ui/tooltip'
import { activeLayer, type GlyphData } from '@/domain'
import { MatchWeightButton } from '@/features/editor/partWeight/MatchWeightButton'
import {
  findSelectedPart,
  type SelectedPart,
} from '@/lib/components/partResize'
import {
  setKeepsStrokeWeight,
  useKeepsStrokeWeight,
} from '@/lib/preferences/strokeWeightPreference'
import { getStroke } from '@/lib/strokes/stroke'
import { ONE_ROW, SCROLLING_ROW } from '@/features/editor/windows/touchSizes'
import { useStore } from '@/store'

interface StrokeWeightSwitchProps {
  blocker: SelectedPart['blocker']
  isDisabled?: boolean
}

export const StrokeWeightSwitch = memo(function StrokeWeightSwitch({
  blocker,
  isDisabled,
}: StrokeWeightSwitchProps) {
  const { t } = useTranslation()
  const isOn = useKeepsStrokeWeight()
  const label = t('editor.keepStrokeWeight')

  return (
    <Box>
      <Tooltip content={t('editor.keepStrokeWeightHint')}>
        <HStack justify="space-between" gap={3}>
          <Text fontSize="xs" whiteSpace="nowrap">
            {label}
          </Text>
          <Switch
            size="sm"
            checked={isOn}
            disabled={isDisabled}
            onCheckedChange={({ checked }) => setKeepsStrokeWeight(checked)}
            aria-label={label}
          />
        </HStack>
      </Tooltip>
      {isOn && blocker ? (
        <Text fontSize="xs" opacity={0.75} role="status">
          {t(
            blocker === 'open'
              ? 'editor.keepStrokeWeightOpen'
              : 'editor.keepStrokeWeightPartial'
          )}
        </Text>
      ) : null}
    </Box>
  )
})

// Strokes with a centre line keep their weight anyway.
export function CanvasResizeOptions({
  glyph,
  children,
}: {
  glyph: GlyphData
  children?: ReactNode
}) {
  const selectedNodeIds = useStore((state) => state.selectedNodeIds)
  const isOn = useKeepsStrokeWeight()
  const { paths, blocker, hasWholeContour } = useMemo(
    () =>
      findSelectedPart(
        activeLayer(glyph).paths.filter((path) => !getStroke(path)),
        selectedNodeIds
      ),
    [glyph, selectedNodeIds]
  )
  // Without a whole contour the setting only matters to those who use it.
  const isRelevant = hasWholeContour || (isOn && paths.length > 0)
  const hasSwitch = selectedNodeIds.length >= 2 && isRelevant

  return (
    <Flex
      // The bar is dark in both modes.
      className="dark"
      colorPalette="gray"
      // Takes the focus of a button that goes away.
      tabIndex={-1}
      outline="none"
      align="center"
      {...ONE_ROW}
      columnGap={3}
      rowGap={1}
      _empty={{ display: 'none' }}
      px={children ? 2 : 3}
      py={children ? 1 : 2}
      borderRadius={BAR_RADIUS}
      css={{ ...ROUND_CONTROLS, ...SCROLLING_ROW }}
      bg="rgba(8, 11, 13, 0.9)"
      border="1px solid"
      borderColor="rgba(247, 235, 64, 0.58)"
      color="whiteAlpha.900"
      backdropFilter="blur(10px)"
    >
      <MatchWeightButton />
      {hasSwitch ? <StrokeWeightSwitch blocker={blocker} /> : null}
      {children}
    </Flex>
  )
}
