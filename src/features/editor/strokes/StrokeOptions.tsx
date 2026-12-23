import { Box, Button, Flex, HStack } from '@chakra-ui/react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { GlyphData, StrokeCut } from '@/domain'
import type { ToolId } from '@/features/editor/canvas/workspace/types'
import { MAX_WEIGHT, MIN_WEIGHT } from '@/features/editor/strokes/changeWeight'
import {
  copyToMasters,
  listOtherMasterLayers,
} from '@/features/editor/strokes/copyToMasters'
import { getNextWeight } from '@/features/editor/strokes/drawing'
import { isPenMode } from '@/features/editor/strokes/penMode'
import { listSelectedStrokes } from '@/features/editor/strokes/selectedStrokes'
import { StrokeCutIcon } from '@/features/editor/strokes/StrokeCutIcon'
import { StrokeNumber } from '@/features/editor/strokes/StrokeNumber'
import {
  finishDrawing,
  useStrokeState,
  type PenMode,
} from '@/features/editor/strokes/strokeState'
import type { Stroke } from '@/lib/strokes/stroke'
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

const sharedValue = <T,>(values: T[]): T | null =>
  values.length > 0 && values.every((value) => value === values[0])
    ? values[0]!
    : null

interface StrokeOptionsProps {
  glyph: GlyphData | null
  canEdit: boolean
  toolId: ToolId
  onSelectTool: (toolId: ToolId) => void
}

export function StrokeOptions({
  glyph,
  canEdit,
  toolId,
  onSelectTool,
}: StrokeOptionsProps) {
  const { t } = useTranslation()
  const selectedNodeIds = useStore((state) => state.selectedNodeIds)
  const next = useStrokeState((state) => state.next)
  const drawing = useStrokeState((state) => state.drawing)
  // The weight for the next stroke is read from it.
  useStrokeState((state) => state.fontWeights)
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
    strokes.length > 0 ? sharedValue(strokes.map((s) => s.cut)) : next.cut
  const hasStrokeControls = isDrawingTool || strokes.length > 0

  return (
    <Flex
      position="absolute"
      left="50%"
      bottom="76px"
      transform="translateX(-50%)"
      w="max-content"
      maxW="calc(100% - 16px)"
      align="center"
      justify="center"
      wrap="wrap"
      columnGap={3}
      rowGap={2}
      px={3}
      py={2}
      borderRadius="sm"
      bg="rgba(8, 11, 13, 0.9)"
      border="1px solid"
      borderColor="rgba(247, 235, 64, 0.58)"
      backdropFilter="blur(10px)"
      role="group"
      aria-label={t('editor.strokeOptions')}
    >
      {isPenMode(toolId) ? (
        <HStack gap={1}>
          {MODES.map(({ id, label }) => (
            <Button
              key={id}
              size="xs"
              h={8}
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
      ) : null}
      {hasStrokeControls ? (
        <>
          {isPenMode(toolId) ? (
            <Box
              display={{ base: 'none', md: 'block' }}
              h={6}
              w="1px"
              bg="whiteAlpha.300"
            />
          ) : null}
          <HStack gap={2}>
            {isAll('upright') ? null : (
              <StrokeNumber
                label={t('editor.strokeWeightLevel')}
                name={t('editor.strokeWeightLevelName')}
                value={sharedValue(weights.map(({ y }) => y))}
                min={MIN_WEIGHT}
                max={MAX_WEIGHT}
                onChange={(value) => setWeight('y', value)}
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
              />
            )}
          </HStack>
          {strokes.length > 0 && !(isDrawingTool && drawing) ? (
            <HStack gap={2}>
              <StrokeNumber
                label={t('editor.strokeStart')}
                name={t('editor.strokeStartName')}
                unit="%"
                value={sharedValue(strokes.map((s) => s.startWeight))}
                min={0}
                max={200}
                onChange={(startWeight) =>
                  change((stroke) => ({ ...stroke, startWeight }))
                }
              />
              <StrokeNumber
                label={t('editor.strokeEnd')}
                name={t('editor.strokeEndName')}
                unit="%"
                value={sharedValue(strokes.map((s) => s.endWeight))}
                min={0}
                max={200}
                onChange={(endWeight) =>
                  change((stroke) => ({ ...stroke, endWeight }))
                }
              />
            </HStack>
          ) : null}
          <HStack gap={1}>
            {CUTS.map(({ id, label }) => (
              <Button
                key={id}
                size="xs"
                minW={8}
                h={8}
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
        </>
      ) : null}
      {isDrawingTool && drawing ? (
        <Button size="xs" h={8} onClick={finishDrawing}>
          {t('editor.strokeFinish')}
        </Button>
      ) : null}
      {toolId === 'pointer' && glyph && listOtherMasterLayers(glyph).length ? (
        <Button
          size="xs"
          h={8}
          variant="ghost"
          color="whiteAlpha.900"
          title={t('editor.strokeToMastersHint')}
          onClick={() =>
            copyToMasters(
              glyph,
              selected.map(({ pathId }) => pathId)
            ).catch(console.error)
          }
        >
          {t('editor.strokeToMasters')}
        </Button>
      ) : null}
      {toolId === 'pointer' && glyph ? (
        <Button
          size="xs"
          h={8}
          variant="ghost"
          color="whiteAlpha.900"
          title={t('editor.strokeReleaseHint')}
          onClick={() =>
            useStore.getState().releaseStrokes(
              glyph.id,
              selected.map(({ pathId }) => pathId)
            )
          }
        >
          {t('editor.strokeRelease')}
        </Button>
      ) : null}
    </Flex>
  )
}
