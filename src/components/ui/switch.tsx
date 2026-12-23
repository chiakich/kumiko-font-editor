import { Switch as ChakraSwitch } from '@chakra-ui/react'
import type { MouseEvent } from 'react'

export type SwitchProps = ChakraSwitch.RootProps

// The canvas needs the space bar back after a click, which focuses late.
const releaseFocus = ({ currentTarget, detail }: MouseEvent<HTMLElement>) => {
  // In a dialog the focus has to stay, as it keeps the shortcuts of the page off.
  const isInDialog = currentTarget.closest(
    '[role="dialog"], [role="alertdialog"]'
  )
  if (detail === 0 || isInDialog) {
    return
  }
  setTimeout(() => {
    const focused = document.activeElement
    if (focused instanceof HTMLElement && currentTarget.contains(focused)) {
      focused.blur()
    }
  })
}

export function Switch({ onClick, ...props }: SwitchProps) {
  return (
    <ChakraSwitch.Root
      {...props}
      onClick={(event) => {
        onClick?.(event)
        releaseFocus(event)
      }}
    >
      <ChakraSwitch.HiddenInput />
      <ChakraSwitch.Control>
        <ChakraSwitch.Thumb />
      </ChakraSwitch.Control>
    </ChakraSwitch.Root>
  )
}
