import { Button, Flex, HStack } from '@chakra-ui/react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { BAR_RADIUS, ROUND_CONTROLS } from '@/features/common/capsule'
import type { StrokeCut } from '@/domain'
import { BrushSizeSlider } from '@/features/editor/canvas/workspace/components/BrushSizeSlider'
import {
  ABOVE_TOOLBAR,
  TOOLBAR_CENTER,
} from '@/features/editor/windows/freeArea'
import {
  ONE_ROW,
  SCROLLING_ROW,
  TOUCH_BAR,
} from '@/features/editor/windows/touchSizes'
import { keepNoteAbove } from '@/features/editor/masters/noteOffset'
import { MAX_WEIGHT, MIN_WEIGHT } from '@/features/editor/strokes/changeWeight'
import { setBrushWeight, useBrushNib } from '@/features/editor/strokes/brushNib'
import {
  getBrushWeight,
  getIsBrushFlat,
  getUsualBrushWeight,
} from '@/features/editor/strokes/drawing'
import { StrokeCutIcon } from '@/features/editor/strokes/StrokeCutIcon'
import { StrokeNumber } from '@/features/editor/strokes/StrokeNumber'
import { useStrokeState } from '@/features/editor/strokes/strokeState'
import { isMacSafari } from '@/features/editor/tools/isMacSafari'
import { usePenInput } from '@/features/editor/tools/penInput'
import {
  setIsBrushEven,
  setIsBrushFlat,
  useBrushFlatChoice,
  useIsBrushEven,
} from '@/lib/preferences/brushPreference'
import { useStore } from '@/store'

interface BrushOptionsProps {
  glyphId: string
  // The nib on the canvas has to be drawn again.
  onChange?: () => void
  onUndo: () => void
  onRedo: () => void
}

export function BrushOptions({
  glyphId,
  onChange,
  ...history
}: BrushOptionsProps) {
  const { t } = useTranslation()
  const hasPressure = usePenInput((state) => state.hasPressure)
  const isPenPlain = usePenInput((state) => state.isPenPlain)
  const isEven = useIsBrushEven()
  const isSizing = useBrushNib((state) => state.isSizing)
  // The weight and the ends are read from all of these.
  useStrokeState((state) => state.next)
  useStrokeState((state) => state.fontWeights)
  useStrokeState((state) => state.fontEnd)
  useBrushFlatChoice()
  useStore((state) => state.fontData?.glyphs[glyphId])
  const weight = getBrushWeight(glyphId)
  const isFlat = getIsBrushFlat()
  const usual = getUsualBrushWeight(glyphId)
  const isUsual = weight.x === usual.x && weight.y === usual.y
  const setWeight = (axis: 'x' | 'y', value: number) =>
    setBrushWeight(glyphId, { ...weight, [axis]: value })

  useEffect(
    () => onChange?.(),
    [onChange, glyphId, weight.x, weight.y, hasPressure, isEven, isSizing]
  )

  const cuts: Array<{ id: StrokeCut; label: string; isFlat: boolean }> = [
    { id: 'round', label: t('editor.strokeCutRound'), isFlat: false },
    { id: 'square', label: t('editor.strokeCutSquare'), isFlat: true },
  ]
  const ways = [
    {
      label: hasPressure
        ? t('editor.brushPressure')
        : t('editor.brushSimulated'),
      hint: [
        hasPressure
          ? t('editor.brushPressureHint')
          : isPenPlain
            ? t('editor.brushPlainPenHint')
            : t('editor.brushSimulatedHint'),
        !hasPressure && isMacSafari(navigator)
          ? t('editor.brushPressureSafari')
          : '',
      ].join(''),
      isEven: false,
    },
    {
      label: t('editor.brushEven'),
      hint: t('editor.brushEvenHint'),
      isEven: true,
    },
  ]

  return (
    <Flex
      ref={keepNoteAbove}
      // The bar is dark in both modes.
      className="dark"
      colorPalette="gray"
      position="absolute"
      left={TOOLBAR_CENTER}
      bottom={ABOVE_TOOLBAR}
      css={{ ...ROUND_CONTROLS, ...TOUCH_BAR, ...SCROLLING_ROW }}
      transform="translateX(-50%)"
      w="max-content"
      {...ONE_ROW}
      maxW="calc(100% - 8px)"
      align="center"
      columnGap={{ base: 2, md: 3 }}
      rowGap={1}
      px={2}
      py={1}
      borderRadius={BAR_RADIUS}
      bg="rgba(8, 11, 13, 0.9)"
      border="1px solid"
      borderColor="rgba(247, 235, 64, 0.58)"
      backdropFilter="blur(10px)"
      role="group"
      aria-label={t('editor.brushOptions')}
    >
      <HStack gap={{ base: 1, md: 2 }}>
        <BrushSizeSlider
          weight={weight}
          usual={usual}
          onChange={(value) => setBrushWeight(glyphId, value)}
        />
        <Button
          size="xs"
          h={7}
          px={{ base: 1.5, md: 2.5 }}
          variant={isUsual ? 'solid' : 'ghost'}
          color={isUsual ? undefined : 'whiteAlpha.900'}
          aria-pressed={isUsual}
          title={t('editor.brushUsualHint')}
          onClick={() => setBrushWeight(glyphId, usual)}
        >
          {t('editor.brushUsual')}
        </Button>
      </HStack>

      <HStack gap={1}>
        {ways.map((way) => (
          <Button
            key={String(way.isEven)}
            size="xs"
            h={7}
            px={{ base: 1.5, md: 2.5 }}
            variant={way.isEven === isEven ? 'solid' : 'ghost'}
            color={way.isEven === isEven ? undefined : 'whiteAlpha.900'}
            aria-pressed={way.isEven === isEven}
            title={way.hint}
            onClick={() => setIsBrushEven(way.isEven)}
          >
            {way.label}
          </Button>
        ))}
      </HStack>
      <HStack gap={2}>
        <StrokeNumber
          label={t('editor.strokeWeightLevel')}
          name={t('editor.strokeWeightLevelName')}
          value={weight.y}
          min={MIN_WEIGHT}
          max={MAX_WEIGHT}
          onChange={(value) => setWeight('y', value)}
          {...history}
        />
        <StrokeNumber
          label={t('editor.strokeWeightUpright')}
          name={t('editor.strokeWeightUprightName')}
          value={weight.x}
          min={MIN_WEIGHT}
          max={MAX_WEIGHT}
          onChange={(value) => setWeight('x', value)}
          {...history}
        />
      </HStack>

      <HStack gap={1}>
        {cuts.map((cut) => (
          <Button
            key={cut.id}
            size="xs"
            minW={7}
            h={7}
            px={0}
            variant={cut.isFlat === isFlat ? 'solid' : 'ghost'}
            color={cut.isFlat === isFlat ? undefined : 'whiteAlpha.900'}
            aria-label={cut.label}
            aria-pressed={cut.isFlat === isFlat}
            title={cut.label}
            onClick={() => setIsBrushFlat(cut.isFlat)}
          >
            <StrokeCutIcon cut={cut.id} />
          </Button>
        ))}
      </HStack>
    </Flex>
  )
}
