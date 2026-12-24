import { Button, IconButton, type IconButtonProps } from '@chakra-ui/react'
import { Settings } from 'iconoir-react'
import { Tooltip } from '@/components/ui/tooltip'
import { useIsWide } from '@/features/editor/windows/windowSize'

export function DockSwitch({
  label,
  hint,
  isOn,
  onClick,
}: {
  label: string
  hint: string
  isOn: boolean
  onClick: () => void
}) {
  const isWide = useIsWide()
  return (
    <Tooltip content={hint}>
      <Button
        size="sm"
        h={{ base: 11, lg: 8 }}
        px={{ base: 2.5, lg: 2, xl: 2.5 }}
        fontSize="xs"
        flexShrink={0}
        variant={isOn ? 'solid' : isWide ? 'ghost' : 'outline'}
        aria-pressed={isOn}
        onClick={onClick}
      >
        {label}
      </Button>
    </Tooltip>
  )
}

export function DockSettingsButton({
  label,
  ...props
}: IconButtonProps & { label: string }) {
  return (
    <IconButton
      size="sm"
      boxSize={{ base: 11, lg: 7 }}
      minW={0}
      variant="ghost"
      color="mutedForeground"
      aria-label={label}
      title={label}
      {...props}
    >
      <Settings width={15} height={15} aria-hidden="true" />
    </IconButton>
  )
}
