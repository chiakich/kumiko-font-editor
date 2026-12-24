import { Box, Button, Flex, HStack, Text } from '@chakra-ui/react'
import { NavArrowDown, NavArrowUp } from 'iconoir-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BAR_RADIUS, ROUND_CONTROLS } from '@/features/common/capsule'
import type { GlyphData, StrokeCut } from '@/domain'
import type { ToolId } from '@/features/editor/canvas/workspace/types'
import {
  ABOVE_TOOLBAR,
  TOOLBAR_CENTER,
} from '@/features/editor/windows/freeArea'
import { TOUCH_BAR } from '@/features/editor/windows/touchSizes'
import { keepNoteAbove } from '@/features/editor/masters/noteOffset'
import { MAX_WEIGHT, MIN_WEIGHT } from '@/features/editor/strokes/changeWeight'
import {
  copyToMasters,
  listOtherMasterLayers,
} from '@/features/editor/strokes/copyToMasters'
import { getNextCut, getNextWeight } from '@/features/editor/strokes/drawing'
import { isPenMode } from '@/features/editor/strokes/penMode'
import { listSelectedStrokes } from '@/features/editor/strokes/selectedStrokes'
import { StrokeCutIcon } from '@/features/editor/strokes/StrokeCutIcon'
import { StrokeNumber } from '@/features/editor/strokes/StrokeNumber'
import {
  finishDrawing,
  useStrokeState,
  type PenMode,
} from '@/features/editor/strokes/strokeState'
import { useHasDrawnStroke } from '@/lib/preferences/strokeHint'
import { MAX_END_WEIGHT, type Stroke } from '@/lib/strokes/stroke'
import { measureDirections } from '@/lib/strokes/strokeLine'
import { useStore } from '@/store'

const CUTS: Array<{ id: StrokeCut; label: string }> = [
  { id: 'square', label: 'editor.strokeCutSquare' },
  { id: 'level', label: 'editor.strokeCutLevel' },
  { id: 'round', label: 'editor.strokeCutRound' },
]

const MODES: Array<{ id: PenMode; label: string }> = [
  { id: 'pen', label: 'editor.penOutline' },
  { id: 'stroke', label: 'editor.penStroke' },
]

const ONE_WAY = 0.97
const BELOW_WIDE = { base: 'block', lg: 'none' }
const HIDDEN = { display: 'none' }

const sharedValue = <T,>(values: T[]): T | null =>
  values.length > 0 && values.every((value) => value === values[0])
    ? values[0]!
    : null

interface StrokeOptionsProps {
  glyph: GlyphData | null
  canEdit: boolean
  toolId: ToolId
  onSelectTool: (toolId: ToolId) => void
  onUndo: () => void
  onRedo: () => void
}

export function StrokeOptions({
  glyph,
  canEdit,
  toolId,
  onSelectTool,
  onUndo,
  onRedo,
}: StrokeOptionsProps) {
  const { t } = useTranslation()
  const selectedNodeIds = useStore((state) => state.selectedNodeIds)
  const [isOpen, setIsOpen] = useState(false)
  const hasDrawn = useHasDrawnStroke()
  const next = useStrokeState((state) => state.next)
  const drawing = useStrokeState((state) => state.drawing)
  // The weight and the ends for the next stroke are read from them.
  useStrokeState((state) => state.fontWeights)
  useStrokeState((state) => state.fontEnd)
  const isUsed = canEdit && (toolId === 'pointer' || toolId === 'stroke')
  const selected = useMemo(
    () => (glyph && isUsed ? listSelectedStrokes(glyph, selectedNodeIds) : []),
    [glyph, isUsed, selectedNodeIds]
  )
  const isDrawingTool = toolId === 'stroke' && canEdit && glyph !== null
  if (!isPenMode(toolId) && selected.length === 0) return null

  const strokes = selected.map(({ stroke }) => stroke)
  const change = (edit: (stroke: Stroke) => Stroke) => {
    if (glyph && selected.length > 0) {
      useStore.getState().updateStrokes(
        glyph.id,
        selected.map(({ pathId, stroke }) => ({ pathId, stroke: edit(stroke) }))
      )
    }
  }
  const weights =
    strokes.length > 0
      ? strokes.map(({ weight }) => weight)
      : glyph && isDrawingTool
        ? [getNextWeight(glyph.id)]
        : []
  const setWeight = (axis: 'x' | 'y', value: number) => {
    if (isDrawingTool && weights[0]) {
      useStrokeState.setState({
        next: { ...next, weight: { ...weights[0], [axis]: value } },
      })
    }
    change((stroke) => ({
      ...stroke,
      weight: { ...stroke.weight, [axis]: value },
    }))
  }
  const setCut = (cut: StrokeCut) => {
    useStrokeState.setState({ next: { ...next, cut } })
    change((stroke) => ({ ...stroke, cut }))
  }
  // The other weight would change nothing that can be seen.
  const directions = strokes.map(({ line }) => measureDirections(line))
  const isAll = (axis: 'level' | 'upright') =>
    directions.length > 0 && directions.every((ways) => ways[axis] >= ONE_WAY)
  const cut =
    strokes.length > 0 ? sharedValue(strokes.map((s) => s.cut)) : getNextCut()
  const hasStrokeControls = isDrawingTool || strokes.length > 0
  const isInProgress = isDrawingTool && drawing !== null
  const hasEnds = strokes.length > 0 && !isInProgress
  const history = { onUndo, onRedo }

  const modes = isPenMode(toolId) ? (
    <HStack
      gap={1}
      display={{ base: isInProgress ? 'none' : 'flex', md: 'flex' }}
    >
      {MODES.map(({ id, label }) => (
        <Button
          key={id}
          size="xs"
          h={7}
          px={{ base: 1.5, md: 2.5 }}
          variant={toolId === id ? 'solid' : 'ghost'}
          color={toolId === id ? undefined : 'whiteAlpha.900'}
          aria-pressed={toolId === id}
          title={t(`${label}Hint`)}
          onClick={() => {
            if (toolId !== id) onSelectTool(id)
          }}
        >
          {t(label)}
        </Button>
      ))}
    </HStack>
  ) : null
  const weightFields = (
    <HStack gap={2}>
      {isAll('upright') ? null : (
        <StrokeNumber
          label={t('editor.strokeWeightLevel')}
          name={t('editor.strokeWeightLevelName')}
          value={sharedValue(weights.map(({ y }) => y))}
          min={MIN_WEIGHT}
          max={MAX_WEIGHT}
          onChange={(value) => setWeight('y', value)}
          {...history}
        />
      )}
      {isAll('level') ? null : (
        <StrokeNumber
          label={t('editor.strokeWeightUpright')}
          name={t('editor.strokeWeightUprightName')}
          value={sharedValue(weights.map(({ x }) => x))}
          min={MIN_WEIGHT}
          max={MAX_WEIGHT}
          onChange={(value) => setWeight('x', value)}
          {...history}
        />
      )}
    </HStack>
  )
  const cuts = (
    <HStack gap={1}>
      {CUTS.map(({ id, label }) => (
        <Button
          key={id}
          size="xs"
          minW={7}
          h={7}
          px={0}
          variant={cut === id ? 'solid' : 'ghost'}
          color={cut === id ? undefined : 'whiteAlpha.900'}
          aria-label={t(label)}
          aria-pressed={cut === id}
          title={t(label)}
          onClick={() => setCut(id)}
        >
          <StrokeCutIcon cut={id} />
        </Button>
      ))}
    </HStack>
  )
  const ends = (
    <HStack gap={2}>
      <StrokeNumber
        label={t('editor.strokeStart')}
        name={t('editor.strokeStartName')}
        unit="%"
        value={sharedValue(strokes.map((s) => s.startWeight))}
        min={0}
        max={MAX_END_WEIGHT}
        onChange={(startWeight) =>
          change((stroke) => ({ ...stroke, startWeight }))
        }
        {...history}
      />
      <StrokeNumber
        label={t('editor.strokeEnd')}
        name={t('editor.strokeEndName')}
        unit="%"
        value={sharedValue(strokes.map((s) => s.endWeight))}
        min={0}
        max={MAX_END_WEIGHT}
        onChange={(endWeight) => change((stroke) => ({ ...stroke, endWeight }))}
        {...history}
      />
    </HStack>
  )
  const pathIds = selected.map(({ pathId }) => pathId)
  // Where the modes are shown there is no room for the cuts on a phone.
  const areCutsBehind = isPenMode(toolId)
  const hasMore = hasEnds || (hasStrokeControls && areCutsBehind)
  const more = (
    <Flex wrap="wrap" align="center" justify="center" columnGap={3} rowGap={2}>
      {areCutsBehind ? (
        <Box display={{ base: 'block', md: 'none' }}>{cuts}</Box>
      ) : null}
      {hasEnds ? <Box display={BELOW_WIDE}>{ends}</Box> : null}
      {toolId === 'pointer' && glyph && listOtherMasterLayers(glyph).length ? (
        <Button
          size="xs"
          h={7}
          variant="ghost"
          color="whiteAlpha.900"
          title={t('editor.strokeToMastersHint')}
          onClick={() => copyToMasters(glyph, pathIds).catch(console.error)}
        >
          {t('editor.strokeToMasters')}
        </Button>
      ) : null}
      {toolId === 'pointer' && glyph ? (
        <Button
          size="xs"
          h={7}
          variant="ghost"
          color="whiteAlpha.900"
          title={t('editor.strokeReleaseHint')}
          onClick={() => useStore.getState().releaseStrokes(glyph.id, pathIds)}
        >
          {t('editor.strokeRelease')}
        </Button>
      ) : null}
    </Flex>
  )

  return (
    <Flex
      ref={keepNoteAbove}
      // The bar is dark in both modes.
      className="dark"
      colorPalette="gray"
      position="absolute"
      left={TOOLBAR_CENTER}
      bottom={ABOVE_TOOLBAR}
      css={{ ...ROUND_CONTROLS, ...TOUCH_BAR }}
      transform="translateX(-50%)"
      w="max-content"
      maxW="calc(100% - 8px)"
      direction="column"
      align="center"
      gap={1.5}
      px={2}
      py={1}
      borderRadius={BAR_RADIUS}
      bg="rgba(8, 11, 13, 0.9)"
      border="1px solid"
      borderColor="rgba(247, 235, 64, 0.58)"
      backdropFilter="blur(10px)"
      role="group"
      aria-label={t('editor.strokeOptions')}
    >
      {isDrawingTool && !hasDrawn ? (
        <Text color="whiteAlpha.900" fontSize="xs" textAlign="center" px={4}>
          <Box as="span" css={{ '@media (pointer: coarse)': HIDDEN }}>
            {t('editor.strokeFirst')}
          </Box>
          <Box as="span" css={{ '@media not (pointer: coarse)': HIDDEN }}>
            {t('editor.strokeFirstTouch')}
          </Box>
        </Text>
      ) : null}
      {hasMore && isOpen ? more : null}
      <Flex
        align="center"
        justify="center"
        wrap="wrap"
        columnGap={{ base: 2, md: 3 }}
        rowGap={1}
      >
        {modes}
        {hasStrokeControls ? weightFields : null}
        {hasStrokeControls ? (
          <Box
            display={{ base: areCutsBehind ? 'none' : 'block', md: 'block' }}
          >
            {cuts}
          </Box>
        ) : null}
        {hasEnds ? (
          <Box display={{ base: 'none', lg: 'block' }}>{ends}</Box>
        ) : null}
        {isInProgress ? (
          <Button size="xs" h={7} onClick={finishDrawing}>
            {t('editor.strokeFinish')}
          </Button>
        ) : null}
        {hasMore ? (
          <Button
            size="xs"
            h={7}
            px={1.5}
            gap={0.5}
            variant="ghost"
            color="whiteAlpha.900"
            display={{
              base: 'flex',
              md: hasEnds ? 'flex' : 'none',
              lg: toolId === 'pointer' ? 'flex' : 'none',
            }}
            aria-expanded={isOpen}
            onClick={() => setIsOpen((current) => !current)}
          >
            {t('editor.strokeMore')}
            {isOpen ? (
              <NavArrowDown width={14} height={14} aria-hidden="true" />
            ) : (
              <NavArrowUp width={14} height={14} aria-hidden="true" />
            )}
          </Button>
        ) : null}
      </Flex>
    </Flex>
  )
}
