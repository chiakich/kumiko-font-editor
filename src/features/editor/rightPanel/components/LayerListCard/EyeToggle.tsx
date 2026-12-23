import { Box } from '@chakra-ui/react'
import { EyeClosed, EyeSolid } from 'iconoir-react'
import type { MouseEvent } from 'react'

export function EyeToggle({
  visible,
  isDisabled = false,
  label,
  onToggle,
}: {
  visible: boolean
  isDisabled?: boolean
  label?: string
  onToggle: () => void
}) {
  return (
    <Box
      lineHeight={0}
      flexShrink={0}
      color={isDisabled ? 'mutedForeground' : 'foreground'}
      opacity={isDisabled ? 0.4 : 1}
      cursor={isDisabled ? 'default' : 'pointer'}
      asChild
    >
      <button
        type="button"
        aria-label={label}
        aria-pressed={label ? visible : undefined}
        onClick={(event: MouseEvent<HTMLButtonElement>) => {
          event.stopPropagation()
          if (!isDisabled) onToggle()
        }}
      >
        {visible ? (
          <EyeSolid width={16} height={16} />
        ) : (
          <EyeClosed width={16} height={16} />
        )}
      </button>
    </Box>
  )
}
