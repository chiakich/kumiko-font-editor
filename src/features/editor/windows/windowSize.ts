import { useSyncExternalStore } from 'react'

// The `lg` of the design system.
const WIDE = '(min-width: 64rem)'
// Both side windows fit beside a character of a readable size.
const ROOMY = '(min-width: 75rem)'

const matches = (query: string) =>
  globalThis.matchMedia?.(query).matches ?? true

const useMatches = (query: string) =>
  useSyncExternalStore(
    (onChange) => {
      const list = globalThis.matchMedia?.(query)
      list?.addEventListener('change', onChange)
      return () => list?.removeEventListener('change', onChange)
    },
    () => matches(query)
  )

export const isWideWindow = () => matches(WIDE)
export const isRoomyWindow = () => matches(ROOMY)
export const useIsWide = () => useMatches(WIDE)
export const useIsRoomy = () => useMatches(ROOMY)
