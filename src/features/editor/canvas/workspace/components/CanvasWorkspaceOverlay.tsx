import { Box, Button, Flex, HStack } from '@chakra-ui/react'
import { NavArrowLeft, NavArrowRight } from 'iconoir-react'
import { memo } from 'react'
import { getCharacterFont } from '@/design/typography'
import { useTranslation } from 'react-i18next'
import type { ToolId } from '@/features/editor/canvas/workspace/types'
import { AVAILABLE_TOOLS } from '@/features/editor/canvas/workspace/types'
import { HistoryButton } from '@/features/editor/canvas/workspace/components/HistoryButton'
import { ToolButton } from '@/features/editor/canvas/workspace/components/ToolButton'
import { BrushOptions } from '@/features/editor/canvas/workspace/components/BrushOptions'
import { isPenMode } from '@/features/editor/strokes/penMode'
import { useStrokeState } from '@/features/editor/strokes/strokeState'
import type { BrushSettings } from '@/features/editor/tools/vectorBrush'

const TOOL_HINTS: Partial<Record<ToolId, string>> = {
  pointer: 'editor.pointerHint',
  ruler: 'editor.rulerHint',
}

interface CanvasWorkspaceOverlayProps {
  activeToolId: ToolId
  brushSettings: BrushSettings
  canRedo: boolean
  canUndo: boolean
  hasNextGlyph: boolean
  hasPreviousGlyph: boolean
  nextGlyphLabel: string | null
  onNextGlyph: () => void
  onPreviousGlyph: () => void
  onBrushSettingsChange: (settings: Partial<BrushSettings>) => void
  previousGlyphLabel: string | null
  onRedo: () => void
  onSelectTool: (toolId: ToolId) => void
  onUndo: () => void
}

export const CanvasWorkspaceOverlay = memo(function CanvasWorkspaceOverlay({
  activeToolId,
  brushSettings,
  canRedo,
  canUndo,
  hasNextGlyph,
  hasPreviousGlyph,
  nextGlyphLabel,
  onNextGlyph,
  onPreviousGlyph,
  onBrushSettingsChange,
  previousGlyphLabel,
  onRedo,
  onSelectTool,
  onUndo,
}: CanvasWorkspaceOverlayProps) {
  const { t } = useTranslation()
  const penMode = useStrokeState((state) => state.penMode)
  const history = (
    <HStack gap={1}>
      <HistoryButton action="undo" isDisabled={!canUndo} onClick={onUndo} />
      <HistoryButton action="redo" isDisabled={!canRedo} onClick={onRedo} />
    </HStack>
  )

  return (
    <>
      {activeToolId === 'brush' ? (
        <BrushOptions
          settings={brushSettings}
          onChange={onBrushSettingsChange}
        />
      ) : null}
      <Button
        position="absolute"
        top={4}
        left={4}
        aria-label={t('editor.previousGlyph')}
        fontFamily={getCharacterFont(previousGlyphLabel ?? '')}
        size="sm"
        variant="outline"
        bg="card"
        borderColor="controlBorder"
        disabled={!hasPreviousGlyph}
        onClick={onPreviousGlyph}
      >
        <NavArrowLeft width={18} height={18} aria-hidden="true" />
        {previousGlyphLabel}
      </Button>
      <Button
        position="absolute"
        top={4}
        right={4}
        aria-label={t('editor.nextGlyph')}
        fontFamily={getCharacterFont(nextGlyphLabel ?? '')}
        size="sm"
        variant="outline"
        bg="card"
        borderColor="controlBorder"
        disabled={!hasNextGlyph}
        onClick={onNextGlyph}
      >
        {nextGlyphLabel}
        <NavArrowRight width={18} height={18} aria-hidden="true" />
      </Button>
      <Box
        display={{ base: 'block', md: 'none' }}
        position="absolute"
        top={4}
        left="50%"
        transform="translateX(-50%)"
        px={1}
        py={0.5}
        borderRadius="sm"
        bg="rgba(8, 11, 13, 0.9)"
      >
        {history}
      </Box>
      <Flex
        position="absolute"
        left="50%"
        bottom={4}
        transform="translateX(-50%)"
        align="center"
        gap={2}
        px={2}
        py={2}
        borderRadius="sm"
        bg="rgba(8, 11, 13, 0.9)"
        border="1px solid"
        borderColor="rgba(247, 235, 64, 0.58)"
        backdropFilter="blur(10px)"
        boxShadow="none"
      >
        <Flex display={{ base: 'none', md: 'flex' }} align="center" gap={2}>
          {history}
          <Box h={6} w="1px" bg="whiteAlpha.300" />
        </Flex>

        <HStack gap={1} align="center">
          {AVAILABLE_TOOLS.map((tool) => (
            <ToolButton
              key={tool.id}
              hint={TOOL_HINTS[tool.id] && t(TOOL_HINTS[tool.id]!)}
              isActive={
                activeToolId === tool.id ||
                (tool.id === 'pen' && isPenMode(activeToolId))
              }
              label={tool.label}
              shortcut={tool.shortcut}
              status={tool.status}
              toolId={tool.id}
              onSelect={(toolId) =>
                onSelectTool(toolId === 'pen' ? penMode : toolId)
              }
            />
          ))}
        </HStack>
      </Flex>
    </>
  )
})
