import { Box, Flex, HStack, IconButton, Menu, Portal } from '@chakra-ui/react'
import { MoreHoriz } from 'iconoir-react'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { BAR_RADIUS, ROUND_CONTROLS } from '@/features/common/capsule'
import { HistoryButton } from '@/features/editor/canvas/workspace/components/HistoryButton'
import { ToolButton } from '@/features/editor/canvas/workspace/components/ToolButton'
import { TOOL_ICONS } from '@/features/editor/canvas/workspace/components/toolIcons'
import {
  AVAILABLE_TOOLS,
  type ToolId,
} from '@/features/editor/canvas/workspace/types'
import { isPenMode } from '@/features/editor/strokes/penMode'
import { useStrokeState } from '@/features/editor/strokes/strokeState'
import {
  EDGE,
  PHONE_NAV_HEIGHT,
  TOOLBAR_CENTER,
} from '@/features/editor/windows/freeArea'
import { useIsWide } from '@/features/editor/windows/windowSize'
import { useWindowStore } from '@/features/editor/windows/windowStore'

interface CanvasToolbarProps {
  activeToolId: ToolId
  canRedo: boolean
  canUndo: boolean
  onRedo: () => void
  onSelectTool: (toolId: ToolId) => void
  onUndo: () => void
  onFit: () => void
}

// The rest is in a menu on a phone, which has no room for all.
const PHONE_TOOLS = new Set<ToolId>([
  'pointer',
  'pen',
  'brush',
  'knife',
  'ruler',
  'hand',
])

const TOOL_HINTS: Partial<Record<ToolId, string>> = {
  pointer: 'editor.pointerHint',
  brush: 'editor.brushHint',
  ruler: 'editor.rulerHint',
}

export const CanvasToolbar = memo(function CanvasToolbar({
  activeToolId,
  canRedo,
  canUndo,
  onRedo,
  onSelectTool,
  onUndo,
  onFit,
}: CanvasToolbarProps) {
  const { t } = useTranslation()
  const penMode = useStrokeState((state) => state.penMode)
  const isWide = useIsWide()
  const hasSheet = useWindowStore(
    ({ parts, sheet }) => parts.isOpen || sheet !== null
  )
  if (!isWide && hasSheet) return null

  const select = (toolId: ToolId) =>
    onSelectTool(toolId === 'pen' ? penMode : toolId)
  const shown = AVAILABLE_TOOLS.filter(
    ({ id }) => isWide || PHONE_TOOLS.has(id)
  )
  const others = AVAILABLE_TOOLS.filter((tool) => !shown.includes(tool))
  const isOtherActive = others.some(({ id }) => id === activeToolId)

  return (
    <Flex
      role="toolbar"
      aria-label={t('editor.tools.title')}
      position="absolute"
      left={TOOLBAR_CENTER}
      bottom={`${isWide ? EDGE : PHONE_NAV_HEIGHT + 8}px`}
      transform="translateX(-50%)"
      align="center"
      gap={{ base: 0.5, lg: 2 }}
      px={{ base: 1, lg: 2 }}
      py={{ base: 1, lg: 2 }}
      borderRadius={BAR_RADIUS}
      css={ROUND_CONTROLS}
      bg="rgba(8, 11, 13, 0.9)"
      border="1px solid"
      borderColor="rgba(247, 235, 64, 0.58)"
      backdropFilter="blur(10px)"
    >
      {isWide ? (
        <>
          <HStack gap={1}>
            <HistoryButton
              action="undo"
              isDisabled={!canUndo}
              onClick={onUndo}
            />
            <HistoryButton
              action="redo"
              isDisabled={!canRedo}
              onClick={onRedo}
            />
          </HStack>
          <Box h={6} w="1px" bg="whiteAlpha.300" />
        </>
      ) : null}
      <HStack gap={{ base: 0.5, lg: 1 }} align="center">
        {shown.map((tool) => (
          <ToolButton
            key={tool.id}
            hint={TOOL_HINTS[tool.id] && t(TOOL_HINTS[tool.id]!)}
            isActive={
              activeToolId === tool.id ||
              (tool.id === 'pen' && isPenMode(activeToolId))
            }
            label={t(`editor.tools.${tool.id}`)}
            shortcut={tool.shortcut}
            status={tool.status}
            toolId={tool.id}
            onSelect={select}
          />
        ))}
      </HStack>
      {others.length > 0 ? (
        <Menu.Root positioning={{ placement: 'top-end' }}>
          <Menu.Trigger asChild>
            <IconButton
              boxSize={11}
              variant={isOtherActive ? 'solid' : 'ghost'}
              color={isOtherActive ? undefined : 'whiteAlpha.900'}
              _hover={isOtherActive ? undefined : { bg: 'whiteAlpha.200' }}
              _expanded={isOtherActive ? undefined : { bg: 'whiteAlpha.300' }}
              aria-label={t('editor.tools.more')}
            >
              <MoreHoriz width={20} height={20} aria-hidden="true" />
            </IconButton>
          </Menu.Trigger>
          <Portal>
            <Menu.Positioner>
              <Menu.Content>
                {others.map(({ id }) => {
                  const Icon = TOOL_ICONS[id]
                  return (
                    <Menu.Item
                      key={id}
                      value={id}
                      minH={11}
                      gap={2.5}
                      onSelect={() => select(id)}
                    >
                      <Icon width={18} height={18} aria-hidden="true" />
                      {t(`editor.tools.${id}`)}
                    </Menu.Item>
                  )
                })}
                <Menu.Separator borderColor="controlBorder" />
                <Menu.Item value="fit" minH={11} onSelect={onFit}>
                  {t('editor.zoom.fitHint')}
                </Menu.Item>
              </Menu.Content>
            </Menu.Positioner>
          </Portal>
        </Menu.Root>
      ) : null}
    </Flex>
  )
})
