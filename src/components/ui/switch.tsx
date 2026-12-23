import { Switch as ChakraSwitch } from '@chakra-ui/react'
import type { MouseEvent } from 'react'

export type SwitchProps = ChakraSwitch.RootProps

// The canvas needs the space bar back after a click, which focuses late.
const releaseFocus = ({ currentTarget, detail }: MouseEvent<HTMLElement>) => {
  if (detail === 0) {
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
