import { Box, Button } from '@chakra-ui/react'
import { Tooltip } from '@/components/ui/tooltip'
import type { ToolId } from '@/features/editor/canvas/workspace/types'
import { TOOL_ICONS } from '@/features/editor/canvas/workspace/components/toolIcons'

interface ToolButtonProps {
  hint?: string
  isActive: boolean
  label: string
  shortcut: string
  status: 'ready'
  toolId: ToolId
  onSelect: (toolId: ToolId) => void
}

export function ToolButton({
  hint,
  isActive,
  label,
  shortcut,
  status,
  toolId,
  onSelect,
}: ToolButtonProps) {
  const ToolIcon = TOOL_ICONS[toolId]

  return (
    <Tooltip
      content={
        <>
          {`${label} (${shortcut})`}
          {hint && <Box fontWeight="normal">{hint}</Box>}
        </>
      }
    >
      <Button
        size="xs"
        minW={{ base: 11, lg: 8 }}
        h={{ base: 11, lg: 8 }}
        px={0}
        borderRadius="sm"
        variant={isActive ? 'solid' : 'ghost'}
        bg={
          isActive
            ? undefined
            : status === 'ready'
              ? 'whiteAlpha.100'
              : 'destructive'
        }
        color={
          isActive ? undefined : status === 'ready' ? 'whiteAlpha.900' : 'black'
        }
        onClick={() => onSelect(toolId)}
        aria-label={label}
        aria-pressed={isActive}
      >
        <ToolIcon width={18} height={18} strokeWidth={1.9} aria-hidden="true" />
      </Button>
    </Tooltip>
  )
}
