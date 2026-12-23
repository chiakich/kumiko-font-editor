import type { KeyboardEvent } from 'react'

export const isComposing = ({ nativeEvent, keyCode }: KeyboardEvent) =>
  // Safari ends the composition before it sends the key.
  nativeEvent.isComposing || keyCode === 229
