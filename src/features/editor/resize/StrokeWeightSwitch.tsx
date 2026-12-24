import { Box, Flex, HStack, Text } from '@chakra-ui/react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Switch } from '@/components/ui/switch'
import { Tooltip } from '@/components/ui/tooltip'
import { activeLayer, type GlyphData } from '@/domain'
import { PartWeightControls } from '@/features/editor/partWeight/PartWeightControls'
import {
  findSelectedPart,
  type SelectedPart,
} from '@/lib/components/partResize'
import {
  setKeepsStrokeWeight,
  useKeepsStrokeWeight,
} from '@/lib/preferences/strokeWeightPreference'
import { getStroke } from '@/lib/strokes/stroke'
import { useStore } from '@/store'

interface StrokeWeightSwitchProps {
  blocker: SelectedPart['blocker']
  isDisabled?: boolean
}

export function StrokeWeightSwitch({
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
}

// Strokes with a centre line keep their weight anyway.
// At the top, as the box of a whole character reaches down to the toolbar.
export function CanvasResizeOptions({ glyph }: { glyph: GlyphData }) {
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
      position="absolute"
      left="50%"
      top={{ base: 14, md: 4 }}
      w="max-content"
      // Leaves room for the comment button next to it.
      maxW="calc(100% - 100px)"
      direction={{ base: 'column', xl: 'row' }}
      align="center"
      columnGap={4}
      rowGap={1.5}
      _empty={{ display: 'none' }}
      transform="translateX(-50%)"
      px={3}
      py={2}
      borderRadius="sm"
      bg="rgba(8, 11, 13, 0.9)"
      border="1px solid"
      borderColor="rgba(247, 235, 64, 0.58)"
      color="whiteAlpha.900"
      backdropFilter="blur(10px)"
    >
      <PartWeightControls glyph={glyph} selectedNodeIds={selectedNodeIds} />
      {hasSwitch ? <StrokeWeightSwitch blocker={blocker} /> : null}
    </Flex>
  )
}
